import type { TriageOutput } from '@swasthsetu/shared';
import { createClientUuid, enqueueOutboxEvent, offlineDb, type SwasthSetuOfflineDB } from './db';
import type { OfflinePatientRecord } from './types';

export type FalseAlarmReasonCode = 'false_alarm' | 'duplicate' | 'patient_left' | 'other';

export interface EmergencyActivationInput {
  episodeId: string;
  patient: OfflinePatientRecord | null;
  triageResult: TriageOutput | null;
  villageName: string | null;
  isManual: boolean;
}

export function deterministicEmergencyTransferEventId(episodeId: string): string {
  return `emg-transfer-${episodeId}`;
}

export function deterministicConfirmArrivalEventId(episodeId: string): string {
  return `confirm-arrival-${episodeId}`;
}

export function deterministicConfirmArrivalTaskId(episodeId: string): string {
  return `task-confirm-arrival-${episodeId}`;
}

const GENERAL_WAITING_INSTRUCTION_KEYS = [
  'instr_stay_with_patient',
  'instr_keep_calm',
  'instr_sit_upright_breathless',
  'instr_recovery_position',
  'instr_press_bleeding',
  'instr_keep_warm',
  'instr_nothing_eat_drink',
  'instr_no_medicines',
] as const;

export function selectWaitingInstructions(triageResult: TriageOutput | null): {
  restrictedSnakebiteOrPoisoning: boolean;
  keys: readonly string[];
} {
  if (!triageResult) {
    return {
      restrictedSnakebiteOrPoisoning: false,
      keys: GENERAL_WAITING_INSTRUCTION_KEYS,
    };
  }
  const hasSnakeOrPoison =
    triageResult.fired_rule_ids.some(
      (id) =>
        id.includes('snakebite') ||
        id.includes('poisoning_overdose'),
    ) ||
    triageResult.reasons.some(
      (r) =>
        r.reason_key.includes('snakebite') ||
        r.reason_key.includes('poisoning'),
    );

  if (hasSnakeOrPoison) {
    return {
      restrictedSnakebiteOrPoisoning: true,
      keys: ['instr_snakebite_poisoning_only'],
    };
  }
  return {
    restrictedSnakebiteOrPoisoning: false,
    keys: GENERAL_WAITING_INSTRUCTION_KEYS,
  };
}

export interface EmergencyShareInput {
  levelLabel: string;
  ageBand: string;
  mainReasons: readonly string[];
  keyVitalsSummary: string;
  villageName: string | null;
}

/**
 * Formats an explicit non-PHI emergency routing summary.
 * Never includes patient name, phone number, patient ID, or audio/transcripts.
 */
export function buildEmergencySharePayload(input: EmergencyShareInput): string {
  const lines = [
    `[SwasthSetu Prototype — ${input.levelLabel}]`,
    `Age pathway: ${input.ageBand}`,
    `Village: ${input.villageName || 'Unknown'}`,
    `Main reasons: ${input.mainReasons.length > 0 ? input.mainReasons.slice(0, 3).join('; ') : 'Manual emergency alert'}`,
    `Key vitals: ${input.keyVitalsSummary || 'Not yet recorded'}`,
  ];
  return lines.join('\n');
}

/**
 * Persists emergency state + deterministic RED outbox events (emergency_transfer + confirm_arrival).
 * Called asynchronously AFTER rendering EmergencyScreen so UI is never blocked on IndexedDB.
 */
export async function persistEmergencyActivation(
  input: EmergencyActivationInput,
  db: SwasthSetuOfflineDB = offlineDb,
): Promise<void> {
  const now = new Date().toISOString();
  const transferEventId = deterministicEmergencyTransferEventId(input.episodeId);
  const arrivalEventId = deterministicConfirmArrivalEventId(input.episodeId);
  const taskId = deterministicConfirmArrivalTaskId(input.episodeId);

  await db.transaction('rw', [db.episodes, db.tasks, db.outbox], async () => {
    const existingEpisode = await db.episodes.get(input.episodeId);
    await db.episodes.put({
      client_episode_id: input.episodeId,
      server_id: existingEpisode?.server_id ?? null,
      client_patient_id: input.patient?.client_patient_id ?? existingEpisode?.client_patient_id ?? null,
      status: 'emergency_transfer',
      current_level: 'RED',
      sync_status: 'pending',
      created_at: existingEpisode?.created_at ?? now,
      updated_at: now,
    });

    const existingTask = await db.tasks.get(taskId);
    if (!existingTask) {
      await db.tasks.put({
        id: taskId,
        client_episode_id: input.episodeId,
        title: `Confirm emergency arrival (${input.villageName ?? 'Emergency'})`,
        status: 'pending',
        priority: 'RED',
        due_at: now,
      });
    }

    await enqueueOutboxEvent(db, {
      client_event_id: transferEventId,
      type: 'emergency_transfer',
      entity_id: input.episodeId,
      priority: 0,
      device_time: now,
      payload: {
        client_episode_id: input.episodeId,
        client_patient_id: input.patient?.client_patient_id ?? null,
        village: input.villageName,
        is_manual: input.isManual,
        level: 'RED',
      },
    });

    await enqueueOutboxEvent(db, {
      client_event_id: arrivalEventId,
      type: 'confirm_arrival',
      entity_id: input.episodeId,
      priority: 0,
      device_time: now,
      payload: {
        client_episode_id: input.episodeId,
        task_id: taskId,
        task_type: 'confirm_arrival',
      },
    });
  });
}

export async function recordEmergencyShareAudit(
  episodeId: string,
  villageName: string | null,
  db: SwasthSetuOfflineDB = offlineDb,
): Promise<void> {
  const now = new Date().toISOString();
  await enqueueOutboxEvent(db, {
    type: 'emergency_location_shared',
    entity_id: episodeId,
    priority: 0,
    device_time: now,
    payload: {
      client_episode_id: episodeId,
      village: villageName,
      phi_excluded: true,
    },
  });
}

export async function recordFalseAlarmCancel(
  input: {
    episodeId: string;
    reasonCode: FalseAlarmReasonCode;
    notes: string;
  },
  db: SwasthSetuOfflineDB = offlineDb,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', [db.episodes, db.tasks, db.outbox], async () => {
    const existing = await db.episodes.get(input.episodeId);
    if (existing) {
      await db.episodes.put({
        ...existing,
        status: 'cancelled',
        updated_at: now,
      });
    }
    const taskId = deterministicConfirmArrivalTaskId(input.episodeId);
    const task = await db.tasks.get(taskId);
    if (task) {
      await db.tasks.put({ ...task, status: 'done' });
    }
    // Note: triage_results record stays intact for clinical audit & weekly digest review!
    await enqueueOutboxEvent(db, {
      client_event_id: `false-alarm-${input.episodeId}-${createClientUuid()}`,
      type: 'emergency_false_alarm',
      entity_id: input.episodeId,
      priority: 0,
      device_time: now,
      payload: {
        client_episode_id: input.episodeId,
        reason_code: input.reasonCode,
        notes: input.notes.trim(),
        notify_assigned_doctor: true,
        flag_weekly_review: true,
      },
    });
  });
}

export async function linkPatientToManualEmergency(
  episodeId: string,
  patient: OfflinePatientRecord,
  db: SwasthSetuOfflineDB = offlineDb,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', [db.episodes, db.outbox], async () => {
    const ep = await db.episodes.get(episodeId);
    if (ep) {
      await db.episodes.put({
        ...ep,
        client_patient_id: patient.client_patient_id,
        updated_at: now,
      });
    }
    await enqueueOutboxEvent(db, {
      client_event_id: `emg-link-${episodeId}-${patient.client_patient_id}`,
      type: 'emergency_patient_linked',
      entity_id: episodeId,
      priority: 0,
      device_time: now,
      payload: {
        client_episode_id: episodeId,
        client_patient_id: patient.client_patient_id,
      },
    });
  });
}
