import { AlertOctagon, Lock, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ApiError, apiRequest } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { EmptyState, ErrorState, Header, SafetyBanner, TranscriptBanner } from '../../core/ui';

const QueueItemSchema = z.object({
  episode_id: z.string(),
  patient_id: z.string(),
  patient_name: z.string(),
  short_code: z.string(),
  age_summary: z.string(),
  sex: z.string(),
  pathway: z.string(),
  current_level: z.enum(['RED', 'YELLOW', 'GREEN']),
  status: z.string(),
  is_emergency: z.boolean(),
  claimed_by: z.string().nullable(),
  claim_expires_at: z.string().nullable(),
  news2_score: z.number().nullable(),
  fired_rules: z.array(z.string()),
  created_at: z.string(),
});

const QueueResponseSchema = z.object({
  items: z.array(QueueItemSchema),
});

const TriageReasonSchema = z.object({
  rule_id: z.string(),
  reason_key: z.string(),
  level: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

const EpisodeDetailSchema = z.object({
  episode_id: z.string(),
  patient_id: z.string(),
  patient_name: z.string().optional(),
  short_code: z.string().optional(),
  age_summary: z.string().optional(),
  sex: z.string().optional(),
  status: z.string(),
  pathway: z.string(),
  current_level: z.enum(['RED', 'YELLOW', 'GREEN']),
  is_emergency: z.boolean(),
  claimed_by: z.string().nullable().optional(),
  claim_expires_at: z.string().nullable().optional(),
  allergies: z.string().nullable().optional(),
  is_pregnant: z.boolean().optional(),
  vitals: z
    .array(
      z.object({
        spo2: z.number().nullable().optional(),
        pulse: z.number().nullable().optional(),
        sbp: z.number().nullable().optional(),
        dbp: z.number().nullable().optional(),
        temp_c: z.number().nullable().optional(),
        resp_rate: z.number().nullable().optional(),
        consciousness: z.string().nullable().optional(),
      }),
    )
    .optional(),
  vitals_summary: z
    .object({
      spo2: z.number().nullable().optional(),
      pulse: z.number().nullable().optional(),
      sbp: z.number().nullable().optional(),
      dbp: z.number().nullable().optional(),
      temp_c: z.number().nullable().optional(),
      resp_rate: z.number().nullable().optional(),
      consciousness: z.string().nullable().optional(),
    })
    .optional(),
  symptoms: z.array(z.string()).optional(),
  danger_signs: z.record(z.string(), z.string()).optional(),
  triage_results: z
    .array(
      z.object({
        id: z.string(),
        stage: z.string(),
        level: z.string(),
        news2_score: z.number().nullable(),
        fired_rules: z.array(z.string()),
        reasons: z.array(TriageReasonSchema),
      }),
    )
    .optional(),
});

const EpisodeResponseSchema = z.object({
  scope: z.string(),
  episode: EpisodeDetailSchema,
});

const ClaimResponseSchema = z.object({
  episode_id: z.string(),
  status: z.string(),
  claimed_by: z.string().nullable(),
  claim_expires_at: z.string().nullable(),
});

type QueueItem = z.infer<typeof QueueItemSchema>;
type EpisodeDetail = z.infer<typeof EpisodeDetailSchema>;

const LEVEL_BADGE: Record<'RED' | 'YELLOW' | 'GREEN', string> = {
  RED: 'bg-triage-red text-white',
  YELLOW: 'bg-triage-yellow-bg text-triage-yellow border border-triage-yellow/40',
  GREEN: 'bg-triage-green-bg text-triage-green border border-triage-green/40',
};

export default function DoctorHome() {
  const { t } = useTranslation(['common', 'doctor', 'triage', 'worker']);
  const { user, logout } = useAuth();

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [selectedCase, setSelectedCase] = useState<EpisodeDetail | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    try {
      const res = await apiRequest('/api/v1/doctor/queue', QueueResponseSchema);
      setQueue(res.items);
      setQueueError(null);
    } catch (err) {
      if (err instanceof ApiError) {
        setQueueError(err.messageKey);
      }
    }
  }, []);

  useEffect(() => {
    void loadQueue();
    const timer = window.setInterval(() => {
      void loadQueue();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadQueue]);

  const openCase = async (episodeId: string) => {
    setClaimError(null);
    const res = await apiRequest(`/api/v1/episodes/${episodeId}`, EpisodeResponseSchema);
    setSelectedCase(res.episode);
  };

  const handleClaim = async () => {
    if (!selectedCase) return;
    setClaiming(true);
    setClaimError(null);
    try {
      const claimed = await apiRequest(
        `/api/v1/episodes/${selectedCase.episode_id}/claim`,
        ClaimResponseSchema,
        { method: 'POST' },
      );
      setSelectedCase({
        ...selectedCase,
        status: claimed.status,
        claimed_by: claimed.claimed_by,
        claim_expires_at: claimed.claim_expires_at,
      });
      await loadQueue();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setClaimError(t('doctor:case.claim_conflict'));
      } else {
        setClaimError(t('doctor:case.claim_conflict'));
      }
    } finally {
      setClaiming(false);
    }
  };

  const redCount = queue.filter((q) => q.current_level === 'RED').length;
  const latestTriage = selectedCase?.triage_results?.[0];
  const latestVitals = selectedCase?.vitals?.[0] ?? selectedCase?.vitals_summary;
  const positiveDangerSigns = Object.entries(selectedCase?.danger_signs ?? {}).filter(
    ([, v]) => v === 'yes' || v === 'not_sure',
  );

  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.doctor')} />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SafetyBanner />
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
          >
            {t('common:actions.logout')}
          </button>
        </div>

        {redCount > 0 ? (
          <div
            role="alert"
            data-testid="doctor-red-banner"
            className="flex items-center gap-3 rounded-panel bg-triage-red p-4 text-white shadow-sm"
          >
            <AlertOctagon className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span className="font-bold">{t('doctor:queue.red_banner', { count: redCount })}</span>
          </div>
        ) : null}

        {selectedCase ? (
          <section className="space-y-4" data-testid="doctor-case-view">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSelectedCase(null)}
                className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
              >
                {t('doctor:queue.back_to_queue')}
              </button>

              <div className="flex items-center gap-2">
                {selectedCase.claimed_by === user?.id ? (
                  <span
                    data-testid="case-claimed-badge"
                    className="inline-flex items-center gap-1.5 rounded-chip bg-triage-green-bg px-3 py-1.5 text-xs font-bold text-triage-green"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('doctor:queue.claimed_you')}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={claiming}
                    onClick={() => void handleClaim()}
                    data-testid="claim-case-btn"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input bg-brand px-4 py-2 text-sm font-bold text-brand-ink disabled:opacity-50"
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    <span>{claiming ? t('doctor:case.claiming') : t('doctor:case.claim_btn')}</span>
                  </button>
                )}
              </div>
            </div>

            {claimError ? <ErrorState message={claimError} /> : null}

            <div className="rounded-panel border border-line bg-surface p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-ink">
                  {selectedCase.patient_name ?? selectedCase.short_code} · {selectedCase.age_summary} /{' '}
                  {selectedCase.sex}
                </h2>
                <span
                  className={`rounded-chip px-3 py-1 text-xs font-extrabold ${LEVEL_BADGE[selectedCase.current_level]}`}
                >
                  {t(`triage:band.${selectedCase.current_level}`)}
                </span>
              </div>
              <div className="text-xs text-ink-soft flex flex-wrap gap-3">
                <span>Pathway: {selectedCase.pathway}</span>
                <span>Status: {selectedCase.status}</span>
                <span>
                  {t('doctor:case.allergies')}: {selectedCase.allergies || t('doctor:case.none')}
                </span>
                {selectedCase.is_pregnant ? <span>{t('doctor:case.pregnant')}</span> : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-panel border border-line bg-surface p-4 space-y-2">
                <h3 className="text-sm font-bold text-ink">{t('doctor:case.vitals_title')}</h3>
                <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
                  <div>
                    <dt className="text-xs text-ink-soft">SpO2</dt>
                    <dd className="font-semibold">{latestVitals?.spo2 ?? '—'}%</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-soft">BP</dt>
                    <dd className="font-semibold">
                      {latestVitals?.sbp ?? '—'}/{latestVitals?.dbp ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-soft">Pulse</dt>
                    <dd className="font-semibold">{latestVitals?.pulse ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-soft">RR</dt>
                    <dd className="font-semibold">{latestVitals?.resp_rate ?? '—'}/min</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-soft">Temp</dt>
                    <dd className="font-semibold">{latestVitals?.temp_c ?? '—'} °C</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-soft">AVPU</dt>
                    <dd className="font-semibold">{latestVitals?.consciousness ?? '—'}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-panel border border-line bg-surface p-4 space-y-2">
                <h3 className="text-sm font-bold text-ink">{t('doctor:case.danger_signs_title')}</h3>
                {positiveDangerSigns.length === 0 ? (
                  <p className="text-sm text-ink-soft">{t('doctor:case.no_danger_signs')}</p>
                ) : (
                  <ul className="list-disc pl-5 text-sm space-y-1">
                    {positiveDangerSigns.map(([id, ans]) => (
                      <li key={id}>
                        {t(`triage:ds.${id}`)} ({ans})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="rounded-panel border border-line bg-surface p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-ink">{t('doctor:case.reasons_title')}</h3>
                {latestTriage?.news2_score !== null && latestTriage?.news2_score !== undefined ? (
                  <span className="text-xs font-bold tabular-nums text-ink-soft">
                    NEWS2: {latestTriage.news2_score}
                  </span>
                ) : null}
              </div>
              <ul className="list-disc pl-5 text-sm space-y-1" data-testid="doctor-case-reasons">
                {(latestTriage?.reasons ?? []).map((r) => (
                  <li key={r.rule_id}>
                    {t(
                      `triage:${r.reason_key.replace(/^triage\./, '')}`,
                      r.params ?? {},
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 rounded-panel border border-line bg-surface p-4">
              <TranscriptBanner />
              <p className="text-xs font-semibold text-ink-soft">
                {t('doctor:case.transcript_prototype_note')}
              </p>
              <p className="rounded-input border border-line bg-paper p-3 text-sm text-ink">
                {t('doctor:case.sample_transcript')}
              </p>
            </div>
          </section>
        ) : (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-xl font-bold text-ink">{t('doctor:queue.title')}</h1>
                <p className="text-xs text-ink-soft">{t('doctor:queue.polling_note')}</p>
              </div>
              <button
                type="button"
                onClick={() => void loadQueue()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-brand"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>{t('doctor:queue.refresh')}</span>
              </button>
            </div>

            {queueError ? <ErrorState message={queueError} /> : null}

            {queue.length === 0 ? (
              <EmptyState title={t('doctor:queue.empty')} />
            ) : (
              <ul className="space-y-2.5" data-testid="doctor-queue-list">
                {queue.map((item) => (
                  <li
                    key={item.episode_id}
                    data-testid={`queue-item-${item.episode_id}`}
                    data-level={item.current_level}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface p-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-chip px-2.5 py-0.5 text-xs font-extrabold ${LEVEL_BADGE[item.current_level]}`}
                        >
                          {t(`triage:band.${item.current_level}`)}
                        </span>
                        <span className="font-bold text-ink">
                          {item.patient_name} ({item.age_summary} / {item.sex})
                        </span>
                      </div>
                      <div className="text-xs text-ink-soft flex flex-wrap gap-2">
                        <span>{item.pathway}</span>
                        <span>· {item.status}</span>
                        {item.news2_score !== null ? <span>· NEWS2 {item.news2_score}</span> : null}
                        <span>
                          ·{' '}
                          {item.claimed_by === user?.id
                            ? t('doctor:queue.claimed_you')
                            : item.claimed_by
                              ? t('doctor:queue.claimed_other')
                              : t('doctor:queue.unclaimed')}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void openCase(item.episode_id)}
                      data-testid={`open-case-${item.episode_id}`}
                      className="min-h-[44px] rounded-input bg-brand px-4 py-2 text-sm font-semibold text-brand-ink"
                    >
                      {t('doctor:queue.open_case')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
