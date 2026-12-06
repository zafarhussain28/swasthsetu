import { z } from 'zod';
import { ApiError, apiRequest } from '../../../core/api/client';
import {
  createClientUuid,
  getOrderedPendingOutbox,
  offlineDb,
  type SwasthSetuOfflineDB,
} from './db';

const SyncEventResultSchema = z.object({
  client_event_id: z.string(),
  status: z.enum(['applied', 'idempotent', 'denied', 'rejected', 'deferred']),
  server_episode_id: z.string().nullable().optional(),
  sync_seq: z.number().nullable().optional(),
  error: z.string().nullable().optional(),
});

const SyncPushResponseSchema = z.object({
  server_time: z.string(),
  results: z.array(SyncEventResultSchema),
});

export interface SyncPushOutcome {
  pushed: number;
  synced: number;
  deferred: number;
  skipped?: 'offline' | 'empty' | 'auth_required' | 'network';
}

export async function pushPendingOutboxOnce(
  db: SwasthSetuOfflineDB = offlineDb,
  allowPatientHeal = true,
): Promise<SyncPushOutcome> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { pushed: 0, synced: 0, deferred: 0, skipped: 'offline' };
  }

  const pending = await getOrderedPendingOutbox(db);
  if (pending.length === 0) {
    return { pushed: 0, synced: 0, deferred: 0, skipped: 'empty' };
  }

  try {
    const res = await apiRequest('/api/v1/sync/push', SyncPushResponseSchema, {
      method: 'POST',
      body: JSON.stringify({
        events: pending.map((e) => ({
          client_event_id: e.client_event_id,
          type: e.type,
          entity_id: e.entity_id,
          priority: e.priority,
          device_time: e.device_time,
          payload: e.payload,
        })),
      }),
    });

    let synced = 0;
    let deferred = 0;
    const missingPatientIds = new Set<string>();
    await db.transaction('rw', [db.outbox, db.meta, db.patients], async () => {
      for (const item of res.results) {
        const existing = await db.outbox.get(item.client_event_id);
        if (!existing) continue;
        if (item.status === 'applied' || item.status === 'idempotent') {
          await db.outbox.update(item.client_event_id, { status: 'synced' });
          synced += 1;
        } else {
          if (item.error === 'policy.patient.missing') {
            const rawPid = existing.payload['client_patient_id'];
            if (typeof rawPid === 'string') {
              missingPatientIds.add(rawPid);
            }
          }
          await db.outbox.update(item.client_event_id, {
            attempts: existing.attempts + 1,
            last_error: item.error ?? item.status,
          });
          deferred += 1;
        }
      }
      for (const pid of missingPatientIds) {
        const pt = await db.patients.get(pid);
        if (!pt) continue;
        await db.outbox.put({
          client_event_id: createClientUuid(),
          type: 'patient_registered',
          entity_id: pt.client_patient_id,
          priority: 0,
          device_time: new Date().toISOString(),
          payload: {
            client_patient_id: pt.client_patient_id,
            name: pt.name,
            sex: pt.sex,
            age_value: pt.age_value,
            age_unit: pt.age_unit,
            village: pt.village,
            preferred_lang: pt.preferred_lang,
            allergies: pt.allergies,
            is_pregnant: pt.is_pregnant,
            shared_phone: pt.shared_phone,
          },
          status: 'pending',
          attempts: 0,
        });
      }
      if (synced > 0) {
        await db.meta.put({ key: 'last_sync_at', value: res.server_time });
      }
    });

    if (allowPatientHeal && missingPatientIds.size > 0) {
      return await pushPendingOutboxOnce(db, false);
    }

    return { pushed: pending.length, synced, deferred };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      return { pushed: 0, synced: 0, deferred: pending.length, skipped: 'auth_required' };
    }
    return { pushed: 0, synced: 0, deferred: pending.length, skipped: 'network' };
  }
}
