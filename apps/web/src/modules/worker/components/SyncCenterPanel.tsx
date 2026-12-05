import { HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusChip } from '../../../core/ui';
import {
  clearSyncedAudioClips,
  getOutboxSummary,
  getStorageStatus,
  offlineDb,
  type StorageStatus,
} from '../offline/db';
import { pushPendingOutboxOnce } from '../offline/syncClient';
import type { OutboxEventRecord } from '../offline/types';

export function SyncCenterPanel({ onChanged }: { onChanged?: () => Promise<void> }) {
  const { t } = useTranslation(['worker', 'common']);
  const [events, setEvents] = useState<OutboxEventRecord[]>([]);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageStatus>({
    usageBytes: 0,
    quotaBytes: 0,
    percentUsed: 0,
    quotaWarning: false,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const loadSync = useCallback(async () => {
    const [allEvents, summary, st] = await Promise.all([
      offlineDb.outbox.toArray(),
      getOutboxSummary(offlineDb),
      getStorageStatus(),
    ]);
    allEvents.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.device_time.localeCompare(b.device_time);
    });
    setEvents(allEvents);
    setLastSync(summary.lastSyncAt);
    setStorage(st);
  }, []);

  useEffect(() => {
    void loadSync();
  }, [loadSync]);

  const handleClearAudio = async () => {
    const removed = await clearSyncedAudioClips(offlineDb);
    setNotice(t('worker:sync.cleared_audio_count', { count: removed }));
    await loadSync();
    if (onChanged) await onChanged();
  };

  const handleSyncNow = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setNotice(t('worker:sync.offline_retry_wait'));
      return;
    }
    setSyncing(true);
    try {
      const outcome = await pushPendingOutboxOnce(offlineDb);
      await loadSync();
      if (onChanged) await onChanged();
      if (outcome.skipped === 'auth_required') {
        setNotice(t('worker:sync.auth_needed'));
      } else if (outcome.skipped === 'network') {
        setNotice(t('worker:sync.network_retry_wait'));
      } else if (outcome.skipped === 'empty') {
        setNotice(t('worker:sync.empty'));
      } else {
        setNotice(t('worker:sync.synced_count', { count: outcome.synced }));
      }
    } finally {
      setSyncing(false);
    }
  };

  const priorityLabel = (p: number) =>
    p === 0 ? 'RED' : p === 1 ? 'YELLOW' : p === 2 ? 'GREEN' : 'OTHER';

  return (
    <section className="space-y-4" data-testid="sync-center-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink">{t('worker:sync.title')}</h2>
        <button
          type="button"
          data-testid="sync-send-now-btn"
          disabled={syncing}
          onClick={() => void handleSyncNow()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input bg-brand px-3 py-1.5 text-sm font-semibold text-brand-ink disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>{t('worker:sync.send_now')}</span>
        </button>
      </div>

      <div className="rounded-panel border border-line bg-surface p-4 text-sm space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-ink-soft">{t('worker:sync.last_sync')}</span>
          <span className="font-semibold text-ink">
            {lastSync ?? t('worker:sync.never_synced')}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-ink-soft">
            <HardDrive className="h-4 w-4" aria-hidden="true" />
            <span>{t('worker:sync.storage_label')}</span>
          </span>
          <span className="tabular-nums font-semibold text-ink">
            {storage.quotaBytes > 0
              ? `${Math.round(storage.usageBytes / 1024)} KB (${storage.percentUsed}%)`
              : `${Math.round(storage.usageBytes / 1024)} KB`}
          </span>
        </div>
        {storage.quotaWarning ? (
          <p className="rounded-input bg-triage-yellow-bg p-2 text-xs font-bold text-triage-yellow">
            {t('worker:sync.quota_warning')}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void handleClearAudio()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('worker:sync.clear_synced_audio')}</span>
        </button>
      </div>

      {notice ? (
        <p role="status" className="rounded-input border border-line bg-paper p-3 text-sm text-ink">
          {notice}
        </p>
      ) : null}

      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">
          {t('worker:sync.queue_heading', { count: events.length })}
        </h3>
        {events.length === 0 ? (
          <p className="rounded-panel border border-line bg-surface p-4 text-sm text-ink-soft">
            {t('worker:sync.empty')}
          </p>
        ) : (
          <ul className="space-y-2" data-testid="sync-outbox-list">
            {events.map((evt) => (
              <li
                key={evt.client_event_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-line bg-surface p-3 text-sm"
              >
                <div>
                  <div className="font-semibold text-ink">{evt.type}</div>
                  <div className="text-xs text-ink-soft">
                    {priorityLabel(evt.priority)} · {evt.device_time}
                  </div>
                </div>
                <StatusChip status={evt.status === 'synced' ? 'synced' : 'pending'} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
