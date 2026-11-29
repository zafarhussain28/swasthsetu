import Dexie, { type Table } from 'dexie';
import type {
  FacilityRecord,
  IntakeDraftRecord,
  MetaRecord,
  OfflineAudioClipRecord,
  OfflineEpisodeRecord,
  OfflineMessageRecord,
  OfflinePatientRecord,
  OfflineSessionRecord,
  OfflineTaskRecord,
  OfflineTriageResultRecord,
  OfflineVitalsRecord,
  OutboxEventRecord,
  OutboxPriority,
  VillageRecord,
} from './types';

export const PRIORITY_FROM_LEVEL: Record<'RED' | 'YELLOW' | 'GREEN', OutboxPriority> = {
  RED: 0,
  YELLOW: 1,
  GREEN: 2,
};

export class SwasthSetuOfflineDB extends Dexie {
  session!: Table<OfflineSessionRecord, 'active'>;
  patients!: Table<OfflinePatientRecord, string>;
  episodes!: Table<OfflineEpisodeRecord, string>;
  intakes!: Table<IntakeDraftRecord, string>;
  vitals!: Table<OfflineVitalsRecord, string>;
  audio_clips!: Table<OfflineAudioClipRecord, string>;
  triage_results!: Table<OfflineTriageResultRecord, string>;
  tasks!: Table<OfflineTaskRecord, string>;
  messages!: Table<OfflineMessageRecord, string>;
  facilities!: Table<FacilityRecord, string>;
  villages!: Table<VillageRecord, string>;
  outbox!: Table<OutboxEventRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor(name = 'swasthsetu_worker_db') {
    super(name);

    this.version(1).stores({
      session: 'id, user_id, role',
      patients: 'client_patient_id, server_id, name, village, phone',
      episodes: 'client_episode_id, client_patient_id, status, current_level, updated_at',
      intakes: 'id, client_episode_id, client_patient_id, updated_at',
      vitals: 'id, client_episode_id, recorded_at',
      audio_clips: 'client_clip_id, client_episode_id, sync_status',
      triage_results: 'id, client_episode_id, level, evaluated_at',
      tasks: 'id, client_episode_id, status, due_at',
      messages: 'id, client_episode_id, received_at',
      facilities: 'id, type, block, available, emergency_capable',
      outbox: 'client_event_id, type, entity_id, priority, device_time, status',
      meta: 'key',
    });

    this.version(2)
      .stores({
        session: 'id, user_id, role',
        patients: 'client_patient_id, server_id, name, village, phone, created_at',
        episodes: 'client_episode_id, client_patient_id, status, current_level, updated_at',
        intakes: 'id, client_episode_id, client_patient_id, intake_status, updated_at',
        vitals: 'id, client_episode_id, recorded_at',
        audio_clips: 'client_clip_id, client_episode_id, intake_id, sync_status',
        triage_results: 'id, client_episode_id, level, evaluated_at',
        tasks: 'id, client_episode_id, status, due_at',
        messages: 'id, client_episode_id, received_at',
        facilities: 'id, type, block, available, emergency_capable',
        villages: 'id, block, name',
        outbox: 'client_event_id, type, entity_id, priority, device_time, status, [priority+device_time]',
        meta: 'key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('intakes')
          .toCollection()
          .modify((draft: Record<string, unknown>) => {
            if (!draft['intake_status']) {
              draft['intake_status'] = 'draft';
            }
          });
        await tx
          .table('outbox')
          .toCollection()
          .modify((evt: Record<string, unknown>) => {
            if (typeof evt['priority'] !== 'number') {
              evt['priority'] = 3;
            }
            if (!evt['status']) {
              evt['status'] = 'pending';
            }
          });
      });
  }
}

export const offlineDb = new SwasthSetuOfflineDB();

export function createClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function enqueueOutboxEvent(
  db: SwasthSetuOfflineDB,
  input: {
    type: string;
    entity_id: string;
    payload: Record<string, unknown>;
    priority: OutboxPriority;
    device_time?: string;
    client_event_id?: string;
  },
): Promise<OutboxEventRecord> {
  const evt: OutboxEventRecord = {
    client_event_id: input.client_event_id ?? createClientUuid(),
    type: input.type,
    entity_id: input.entity_id,
    payload: input.payload,
    priority: input.priority,
    device_time: input.device_time ?? new Date().toISOString(),
    attempts: 0,
    status: 'pending',
  };
  await db.outbox.put(evt);
  return evt;
}

export async function getOrderedPendingOutbox(
  db: SwasthSetuOfflineDB,
): Promise<OutboxEventRecord[]> {
  const rows = await db.outbox.where('status').equals('pending').toArray();
  return rows.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.device_time.localeCompare(b.device_time);
  });
}

export interface OutboxSummary {
  pendingCount: number;
  redPendingCount: number;
  lastSyncAt: string | null;
}

export async function getOutboxSummary(db: SwasthSetuOfflineDB): Promise<OutboxSummary> {
  const pending = await db.outbox.where('status').equals('pending').toArray();
  const lastSyncRow = await db.meta.get('last_sync_at');
  return {
    pendingCount: pending.length,
    redPendingCount: pending.filter((e) => e.priority === 0).length,
    lastSyncAt: typeof lastSyncRow?.value === 'string' ? lastSyncRow.value : null,
  };
}

export interface StorageStatus {
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  quotaWarning: boolean;
}

export async function getStorageStatus(warnThresholdPct = 80): Promise<StorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { usageBytes: 0, quotaBytes: 0, percentUsed: 0, quotaWarning: false };
  }
  const est = await navigator.storage.estimate();
  const usageBytes = est.usage ?? 0;
  const quotaBytes = est.quota ?? 0;
  const percentUsed = quotaBytes > 0 ? Math.round((usageBytes / quotaBytes) * 100) : 0;
  return {
    usageBytes,
    quotaBytes,
    percentUsed,
    quotaWarning: quotaBytes > 0 && percentUsed >= warnThresholdPct,
  };
}

export async function clearSyncedAudioClips(db: SwasthSetuOfflineDB): Promise<number> {
  const syncedClips = await db.audio_clips.where('sync_status').equals('synced').toArray();
  const pendingEpisodes = new Set(
    (await db.outbox.where('status').equals('pending').toArray()).map((e) => e.entity_id),
  );
  const deletableIds = syncedClips
    .filter((clip) => !pendingEpisodes.has(clip.client_episode_id))
    .map((clip) => clip.client_clip_id);
  await db.audio_clips.bulkDelete(deletableIds);
  return deletableIds.length;
}

export class UnsyncedDataError extends Error {
  readonly pendingCount: number;
  constructor(pendingCount: number) {
    super(`Cannot wipe local data with ${pendingCount} pending outbox events without confirmation.`);
    this.name = 'UnsyncedDataError';
    this.pendingCount = pendingCount;
  }
}

export async function wipeLocalPatientData(
  db: SwasthSetuOfflineDB,
  options: { confirmed: boolean } = { confirmed: false },
): Promise<void> {
  const pendingCount = await db.outbox.where('status').equals('pending').count();
  if (pendingCount > 0 && !options.confirmed) {
    throw new UnsyncedDataError(pendingCount);
  }
  await db.transaction(
    'rw',
    [
      db.session,
      db.patients,
      db.episodes,
      db.intakes,
      db.vitals,
      db.audio_clips,
      db.triage_results,
      db.tasks,
      db.messages,
      db.outbox,
      db.meta,
    ],
    async () => {
      await Promise.all([
        db.session.clear(),
        db.patients.clear(),
        db.episodes.clear(),
        db.intakes.clear(),
        db.vitals.clear(),
        db.audio_clips.clear(),
        db.triage_results.clear(),
        db.tasks.clear(),
        db.messages.clear(),
        db.outbox.clear(),
        db.meta.clear(),
      ]);
    },
  );
}
