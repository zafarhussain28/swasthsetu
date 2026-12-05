import { CheckCircle2, HelpCircle } from 'lucide-react';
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

type PatientEpisode = z.infer<typeof PatientEpisodeSchema>;

export default function PatientHome() {
  const { t, i18n } = useTranslation(['common', 'patient', 'triage']);
  const { logout } = useAuth();
  const [episodes, setEpisodes] = useState<PatientEpisode[]>([]);
  const [helpSent, setHelpSent] = useState(false);

  const loadEpisodes = useCallback(async () => {
    try {
      const res = await apiRequest('/api/v1/patient/episodes', PatientEpisodesResponseSchema);
      setEpisodes(res.items);
    } catch {
      // Offline / unauthenticated fallback stays empty cleanly
    }
  }, []);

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
                      {ep.tasks.map((tk) => (
                        <li
                          key={tk.id}
                          className="flex items-center justify-between rounded-input border border-line bg-paper p-3 text-sm"
                        >
                          <span className="font-medium text-ink">
                            {typeof tk.evidence['test_name'] === 'string'
                              ? tk.evidence['test_name']
                              : tk.type}
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-soft">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            {tk.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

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
              </section>
            );
          })
        )}
      </main>
    </div>
  );
}
