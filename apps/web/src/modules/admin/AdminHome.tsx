import { ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { apiRequest } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { FormField, Header } from '../../core/ui';

const AdminSummarySchema = z.object({
  prototype_label: z.string(),
  episodes_total: z.number(),
  by_level: z.object({
    RED: z.number(),
    YELLOW: z.number(),
    GREEN: z.number(),
  }),
  tasks_total: z.number(),
  tasks_done: z.number(),
  care_completion_rate: z.number(),
});

const MockVerifySchema = z.object({
  prototype_label: z.string(),
  registration_number: z.string(),
  state_council: z.string(),
  decision: z.string(),
  rule_id: z.string(),
  matched_name: z.string().nullable(),
});
const ResetDemoSchema = z.object({
  status: z.string(),
  prototype_label: z.string(),
});

type AdminSummary = z.infer<typeof AdminSummarySchema>;
type MockVerifyResult = z.infer<typeof MockVerifySchema>;

export default function AdminHome() {
  const { t } = useTranslation(['common', 'admin']);
  const { logout } = useAuth();
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [regNumber, setRegNumber] = useState('TSMC-DEMO-2026');
  const [stateCouncil, setStateCouncil] = useState('TSMC');
  const [verifyResult, setVerifyResult] = useState<MockVerifyResult | null>(null);
  const [resetDone, setResetDone] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiRequest('/api/v1/admin/summary', AdminSummarySchema);
      setSummary(res);
    } catch {
      // Unauthenticated or offline
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    const res = await apiRequest('/api/v1/admin/verify-doctor-mock', MockVerifySchema, {
      method: 'POST',
      body: JSON.stringify({
        registration_number: regNumber,
        state_council: stateCouncil,
      }),
    });
    setVerifyResult(res);
  };

  const handleResetDemo = async () => {
    await apiRequest('/api/v1/admin/reset-demo', ResetDemoSchema, {
      method: 'POST',
    });
    setResetDone(true);
    await loadSummary();
  };

  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.admin')} />
      <main className="mx-auto max-w-4xl space-y-5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-ink">{t('admin:console.title')}</h1>
            <p className="text-sm text-ink-soft">{t('admin:console.no_phi_notice')}</p>
          </div>
          <div className="flex items-center gap-3">
            {import.meta.env.VITE_DEMO_MODE === 'true' ? (
              <button
                type="button"
                data-testid="admin-reset-demo-btn"
                onClick={() => void handleResetDemo()}
                className="min-h-[44px] text-sm font-semibold text-brand underline"
              >
                {t('admin:console.reset_demo_link')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void logout()}
              className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
            >
              {t('common:actions.logout')}
            </button>
          </div>
        </div>
        {resetDone ? (
          <p role="status" className="text-sm font-semibold text-triage-green">
            {t('admin:console.reset_demo_done')}
          </p>
        ) : null}

        {summary ? (
          <section
            data-testid="admin-summary-card"
            className="space-y-3 rounded-panel border border-line bg-surface p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-ink">{t('admin:console.summary_title')}</h2>
              <span className="rounded-chip border border-line bg-paper px-2.5 py-0.5 text-xs font-semibold text-ink-soft">
                {summary.prototype_label}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-input border border-brand bg-paper p-3">
                <div className="text-xs font-semibold text-ink-soft">
                  {t('admin:console.completion_rate')}
                </div>
                <div
                  data-testid="admin-completion-rate"
                  className="mt-1 tabular-nums text-2xl font-extrabold text-brand"
                >
                  {summary.care_completion_rate}%
                </div>
                <div className="text-xs text-ink-soft">
                  {t('admin:console.tasks_progress', {
                    done: summary.tasks_done,
                    total: summary.tasks_total,
                  })}
                </div>
              </div>

              <div className="rounded-input border border-triage-red bg-triage-red-bg p-3">
                <div className="text-xs font-bold text-triage-red">RED</div>
                <div data-testid="admin-count-red" className="mt-1 tabular-nums text-2xl font-bold text-triage-red">
                  {summary.by_level.RED}
                </div>
              </div>

              <div className="rounded-input border border-triage-yellow bg-triage-yellow-bg p-3">
                <div className="text-xs font-bold text-triage-yellow">YELLOW</div>
                <div data-testid="admin-count-yellow" className="mt-1 tabular-nums text-2xl font-bold text-triage-yellow">
                  {summary.by_level.YELLOW}
                </div>
              </div>

              <div className="rounded-input border border-triage-green bg-triage-green-bg p-3">
                <div className="text-xs font-bold text-triage-green">GREEN</div>
                <div data-testid="admin-count-green" className="mt-1 tabular-nums text-2xl font-bold text-triage-green">
                  {summary.by_level.GREEN}
                </div>
              </div>
            </div>

            <div className="text-xs font-medium text-ink-soft">
              {t('admin:console.episodes_total', { count: summary.episodes_total })}
            </div>
          </section>
        ) : null}

        {import.meta.env.VITE_DEMO_MODE === 'true' ? (
          <section className="space-y-3 rounded-panel border border-line bg-surface p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-brand" aria-hidden="true" />
              <h2 className="text-base font-bold text-ink">{t('admin:console.verify_title')}</h2>
            </div>

            <form onSubmit={(e) => void handleVerify(e)} className="grid gap-3 sm:grid-cols-3">
              <FormField
                id="reg-number"
                label={t('admin:console.reg_number')}
                type="text"
                value={regNumber}
                onChange={(e) => setRegNumber(e.target.value)}
              />
              <FormField
                id="state-council"
                label={t('admin:console.state_council')}
                type="text"
                value={stateCouncil}
                onChange={(e) => setStateCouncil(e.target.value)}
              />
              <div className="flex items-end">
                <button
                  type="submit"
                  data-testid="verify-doctor-mock-btn"
                  className="min-h-[44px] w-full rounded-input bg-brand px-4 py-2 text-sm font-bold text-brand-ink"
                >
                  {t('admin:console.verify_btn')}
                </button>
              </div>
            </form>

            {verifyResult ? (
              <div
                data-testid="verify-doctor-result"
                className="rounded-input border border-triage-green bg-paper p-3 text-sm"
              >
                <div className="text-xs font-semibold text-ink-soft">
                  {verifyResult.prototype_label}
                </div>
                <div className="mt-1 font-bold text-ink">
                  {t('admin:console.decision_label', {
                    decision: verifyResult.decision,
                    rule: verifyResult.rule_id,
                  })}
                </div>
                {verifyResult.matched_name ? (
                  <div className="text-xs text-ink-soft">{verifyResult.matched_name}</div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
      </main>
    </div>
  );
}
