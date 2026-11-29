import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { ErrorState, FormField, Header } from '../../core/ui';

export default function LoginPage() {
  const { t } = useTranslation(['common', 'errors']);
  const { login } = useAuth();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [healthText, setHealthText] = useState<string | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkCount, setCheckCount] = useState(0);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const res = await fetch('/api/v1/healthz');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { status: string; db: string; asr_mode: string };
        if (active) {
          setHealthText(`API: ${data.status} | DB: ${data.db} | ASR: ${data.asr_mode}`);
          setHealthError(null);
        }
      } catch (err) {
        if (active) {
          setHealthText(null);
          setHealthError(err instanceof Error ? err.message : 'Network error');
        }
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [checkCount]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const user = await login(identifier, password);
      await navigate(`/${user.role}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(t(err.messageKey));
      } else {
        setErrorMsg(t('errors:network'));
      }
    }
  };

  return (
    <div className="min-h-screen bg-paper">
      <Header />
      <main className="mx-auto max-w-md space-y-6 p-6">
        <div className="rounded-panel border border-line bg-surface p-6">
          <h1 className="text-2xl font-bold text-ink">{t('common:app.name')}</h1>
          <p className="mt-1 text-sm text-ink-soft">{t('common:app.prototype_notice')}</p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <FormField
              id="login-identifier"
              label="Email / Phone"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
            <FormField
              id="login-password"
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {errorMsg ? <ErrorState message={errorMsg} /> : null}
            <button
              type="submit"
              className="min-h-[48px] w-full rounded-input bg-brand px-4 py-2 font-semibold text-brand-ink"
            >
              {t('common:actions.login')}
            </button>
          </form>
        </div>

        <div className="rounded-panel border border-line bg-surface p-4" data-testid="health-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-ink-soft">System health</span>
            <button
              type="button"
              onClick={() => setCheckCount((c) => c + 1)}
              className="min-h-[48px] rounded-input border border-line bg-paper px-3 py-1 text-sm font-medium text-brand"
              data-testid="health-retry"
            >
              {t('common:actions.retry')}
            </button>
          </div>
          {healthText ? (
            <p className="mt-1 font-semibold text-triage-green" data-testid="health-ok">
              {healthText}
            </p>
          ) : healthError ? (
            <p className="mt-1 font-semibold text-triage-red" data-testid="health-error">
              Offline or API unreachable ({healthError})
            </p>
          ) : (
            <p className="mt-1 text-ink-soft" data-testid="health-loading">
              {t('common:states.loading')}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
