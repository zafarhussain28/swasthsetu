import { AlertTriangle, CheckCircle2, HelpCircle, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { apiRequest } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { EmptyState, Header, SafetyBanner } from '../../core/ui';

const PatientEpisodeSchema = z.object({
  episode_id: z.string(),
  patient_name: z.string(),
  status: z.string(),
  current_level: z.enum(['RED', 'YELLOW', 'GREEN']),
  next_step: z.string(),
  progress: z.object({
    done: z.number(),
    total: z.number(),
  }),
  tasks: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      status: z.string(),
      facility_id: z.string().nullable().optional(),
      due_at: z.string().nullable(),
      evidence: z.record(z.string(), z.unknown()),
    }),
  ),
  messages: z.array(
    z.object({
      id: z.string(),
      rendered_en: z.string(),
      rendered_hi: z.string(),
      rendered_te: z.string(),
      created_at: z.string(),
    }),
  ),
  prescription: z
    .object({
      body_text: z.string(),
      sha256: z.string(),
      footer_snapshot: z.record(z.string(), z.string()),
    })
    .nullable(),
});

const PatientEpisodesResponseSchema = z.object({
  items: z.array(PatientEpisodeSchema),
});

const FacilityItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  phone: z.string(),
  available: z.boolean(),
  unavailable_reason: z.string().nullable().optional(),
});
const FacilitiesResponseSchema = z.object({
  items: z.array(FacilityItemSchema),
});
const RecoverResponseSchema = z.object({
  task_id: z.string(),
  attempt_id: z.string(),
  proposed_facility: z.object({
    id: z.string(),
    name: z.string(),
    phone: z.string(),
    distance_km: z.number(),
  }),
});
const CompleteTaskResponseSchema = z.object({
  id: z.string(),
  status: z.string(),
  verify_status: z.string(),
});

type PatientEpisode = z.infer<typeof PatientEpisodeSchema>;
type FacilityItem = z.infer<typeof FacilityItemSchema>;

export default function PatientHome() {
  const { t, i18n } = useTranslation(['common', 'patient', 'triage']);
  const { logout } = useAuth();
  const [episodes, setEpisodes] = useState<PatientEpisode[]>([]);
  const [facilities, setFacilities] = useState<Record<string, FacilityItem>>({});
  const [recoveredMap, setRecoveredMap] = useState<
    Record<string, { name: string; phone: string; distance: number }>
  >({});
  const [helpSent, setHelpSent] = useState(false);

  const loadEpisodes = useCallback(async () => {
    try {
      const res = await apiRequest('/api/v1/patient/episodes', PatientEpisodesResponseSchema);
      setEpisodes(res.items);
    } catch {
      // Offline / unauthenticated fallback stays empty cleanly
    }
    try {
      const facRes = await apiRequest('/api/v1/facilities', FacilitiesResponseSchema);
      const map: Record<string, FacilityItem> = {};
      for (const f of facRes.items) {
        map[f.id] = f;
      }
      setFacilities(map);
    } catch {
      // Optional facility enrichment
    }
  }, []);

  const handleRecoverTask = async (taskId: string) => {
    const res = await apiRequest(`/api/v1/tasks/${taskId}/recover`, RecoverResponseSchema, {
      method: 'POST',
    });
    setRecoveredMap((prev) => ({
      ...prev,
      [taskId]: {
        name: res.proposed_facility.name,
        phone: res.proposed_facility.phone,
        distance: res.proposed_facility.distance_km,
      },
    }));
    await loadEpisodes();
  };

  const handleCompleteTask = async (taskId: string) => {
    await apiRequest(`/api/v1/tasks/${taskId}/complete`, CompleteTaskResponseSchema, {
      method: 'POST',
    });
    await loadEpisodes();
  };

  useEffect(() => {
    void loadEpisodes();
  }, [loadEpisodes]);

  const lang = i18n.language === 'hi' || i18n.language === 'te' ? i18n.language : 'en';

  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.patient')} />
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <SafetyBanner />
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
          >
            {t('common:actions.logout')}
          </button>
        </div>

        <h1 className="text-xl font-bold text-ink">{t('patient:next_step.title')}</h1>

        {episodes.length === 0 ? (
          <EmptyState title={t('patient:next_step.empty')} />
        ) : (
          episodes.map((ep) => {
            const latestMsg = ep.messages[0];
            const msgBody = latestMsg
              ? lang === 'hi'
                ? latestMsg.rendered_hi
                : lang === 'te'
                  ? latestMsg.rendered_te
                  : latestMsg.rendered_en
              : null;

            return (
              <section
                key={ep.episode_id}
                data-testid="patient-episode-card"
                className="space-y-4"
              >
                <div
                  data-testid="patient-next-step-card"
                  className="rounded-panel border-2 border-brand bg-surface p-5 space-y-2"
                >
                  <div className="text-xs font-bold uppercase tracking-wide text-brand">
                    {ep.patient_name} · {ep.status}
                  </div>
                  <div className="text-lg font-extrabold text-ink">{ep.next_step}</div>
                  <div
                    data-testid="patient-progress"
                    className="text-sm font-semibold text-ink-soft tabular-nums"
                  >
                    {t('patient:next_step.progress', {
                      done: ep.progress.done,
                      total: ep.progress.total,
                    })}
                  </div>
                </div>

                {ep.prescription ? (
                  <div
                    data-testid="patient-prescription-card"
                    className="rounded-panel border border-line bg-surface p-4 space-y-2"
                  >
                    <h2 className="text-sm font-bold text-ink">{t('patient:next_step.rx_title')}</h2>
                    <pre className="whitespace-pre-wrap rounded-input border border-line bg-paper p-3 text-sm text-ink">
                      {ep.prescription.body_text}
                    </pre>
                    <div className="font-mono text-xs text-ink-soft">
                      SHA-256: {ep.prescription.sha256.slice(0, 16)}…
                    </div>
                  </div>
                ) : null}

                {msgBody ? (
                  <div className="rounded-panel border border-line bg-surface p-4">
                    <pre
                      data-testid="patient-message-body"
                      className="whitespace-pre-wrap text-sm text-ink"
                    >
                      {msgBody}
                    </pre>
                  </div>
                ) : null}

                {ep.tasks.length > 0 ? (
                  <div className="rounded-panel border border-line bg-surface p-4 space-y-2">
                    <h2 className="text-sm font-bold text-ink">
                      {t('patient:next_step.tasks_title')}
                    </h2>
                    <ul className="space-y-2">
                      {ep.tasks.map((tk) => {
                        const fac = tk.facility_id ? facilities[tk.facility_id] : undefined;
                        const recovered = recoveredMap[tk.id];
                        return (
                          <li
                            key={tk.id}
                            data-testid={`patient-task-${tk.id}`}
                            className="space-y-2 rounded-input border border-line bg-paper p-3 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="font-medium text-ink">
                                  {typeof tk.evidence['test_name'] === 'string'
                                    ? tk.evidence['test_name']
                                    : tk.type}
                                </div>
                                {fac ? (
                                  <div className="text-xs text-ink-soft">
                                    {fac.name} · {fac.phone}
                                  </div>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-soft">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  {tk.status}
                                </span>
                                {tk.status !== 'done' ? (
                                  <button
                                    type="button"
                                    data-testid={`complete-task-btn-${tk.id}`}
                                    onClick={() => void handleCompleteTask(tk.id)}
                                    className="min-h-[36px] rounded-input bg-brand px-3 py-1 text-xs font-bold text-brand-ink"
                                  >
                                    {t('patient:next_step.mark_done')}
                                  </button>
                                ) : null}
                              </div>
                            </div>

                            {fac && !fac.available ? (
                              <div className="space-y-2 rounded-input border border-triage-yellow bg-triage-yellow-bg p-2.5 text-xs">
                                <div className="flex items-center gap-1.5 font-bold text-triage-yellow">
                                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                                  <span>
                                    {t('patient:next_step.unavailable_lab')}
                                    {fac.unavailable_reason ? ` — ${fac.unavailable_reason}` : ''}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  data-testid="recover-lab-btn"
                                  onClick={() => void handleRecoverTask(tk.id)}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-input bg-brand px-3 py-1.5 text-xs font-bold text-brand-ink"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('patient:next_step.recover_btn')}</span>
                                </button>
                              </div>
                            ) : null}

                            {recovered ? (
                              <div
                                data-testid="recovered-facility-msg"
                                className="rounded-input border border-triage-green bg-surface p-2 text-xs font-semibold text-triage-green"
                              >
                                {t('patient:next_step.recovered_msg', {
                                  name: recovered.name,
                                  distance: recovered.distance,
                                  phone: recovered.phone,
                                })}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                {import.meta.env.VITE_DEMO_MODE === 'true' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setHelpSent(true)}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-input border border-line bg-surface px-4 py-2 text-sm font-semibold text-brand"
                    >
                      <HelpCircle className="h-4 w-4" aria-hidden="true" />
                      <span>{t('patient:next_step.ask_help')}</span>
                    </button>
                    {helpSent ? (
                      <p role="status" className="text-sm font-semibold text-triage-green">
                        {t('patient:next_step.help_requested')}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </section>
            );
          })
        )}
      </main>
    </div>
  );
}
