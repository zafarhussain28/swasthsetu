import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { ErrorState, FormField, Header } from '../../core/ui';
import { offlineDb } from '../worker/offline/db';
import { getOfflineWindowStatus } from '../worker/offline/offlineAuth';
import type { OfflineSessionRecord } from '../worker/offline/types';

export default function LoginPage() {
  const { t, i18n } = useTranslation(['common', 'errors', 'worker']);
  const { login, unlockWithPin, activateDemoWorkerOfflineSession } = useAuth();
  const navigate = useNavigate();
  const isDemoMode = import.meta.env.VITE_DEMO_MODE === 'true';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cachedSession, setCachedSession] = useState<OfflineSessionRecord | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [demoName, setDemoName] = useState('');
  const [demoPin, setDemoPin] = useState('');
  const [demoError, setDemoError] = useState<string | null>(null);
  const [healthText, setHealthText] = useState<string | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkCount, setCheckCount] = useState(0);

  useEffect(() => {
    void offlineDb.session
      .get('active')
      .then((rec) => setCachedSession(rec ?? null))
      .catch(() => setCachedSession(null));
  }, []);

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

  const handlePinUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const res = await unlockWithPin(pin);
    if (res.ok) {
      await navigate('/worker');
      return;
    }
    if (res.reason === 'expired') {
      setPinError(t('worker:offline_pin.window_expired'));
    } else if (res.reason === 'locked') {
      setPinError(t('worker:offline_pin.locked'));
    } else {
      setPinError(
        t('worker:offline_pin.invalid_attempts', { count: res.remainingAttempts }),
      );
    }
  };

  const handleDemoWorkerSetup = async (e: FormEvent) => {
    e.preventDefault();
    if (!isDemoMode) return;
    setDemoError(null);
    const langPref =
      i18n.language === 'hi' || i18n.language === 'te' ? i18n.language : 'en';
    try {
      await activateDemoWorkerOfflineSession({
        name: demoName,
        pin: demoPin,
        langPref,
      });
      await navigate('/worker');
    } catch {
      setDemoError(t('common:demo.worker_invalid'));
    }
  };

  const windowInfo = cachedSession ? getOfflineWindowStatus(cachedSession) : null;

  return (
    <div className="min-h-screen bg-paper">
      <Header />
      <main className="mx-auto max-w-md space-y-6 p-6">
        {isDemoMode ? (
          <div
            role="status"
            data-testid="demo-mode-ribbon"
            className="rounded-panel border border-triage-yellow bg-triage-yellow-bg px-4 py-2.5 text-xs font-bold text-triage-yellow"
          >
            {t('common:demo.ribbon')}
          </div>
        ) : null}
        {cachedSession ? (
          <div
            className="rounded-panel border border-brand/30 bg-surface p-5"
            data-testid="offline-pin-card"
          >
            <h2 className="text-lg font-bold text-ink">{t('worker:offline_pin.unlock_title')}</h2>
            <p className="mt-1 text-sm text-ink-soft">
              {cachedSession.name} ·{' '}
              {windowInfo?.expired
                ? t('worker:offline_pin.window_expired')
                : t('worker:offline_pin.days_left', { days: windowInfo?.daysRemaining ?? 0 })}
            </p>
            <form onSubmit={(e) => void handlePinUnlock(e)} className="mt-4 space-y-3">
              <FormField
                id="offline-pin-input"
                label={t('worker:offline_pin.pin_label')}
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
              {pinError ? <ErrorState message={pinError} /> : null}
              <button
                type="submit"
                disabled={windowInfo?.expired || cachedSession.pin_locked}
                data-testid="offline-pin-submit"
                className="min-h-[48px] w-full rounded-input bg-brand px-4 py-2 font-semibold text-brand-ink disabled:opacity-50"
              >
                {t('worker:offline_pin.unlock_btn')}
              </button>
            </form>
          </div>
        ) : null}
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

        {isDemoMode ? (
          <div
            className="rounded-panel border border-triage-yellow/50 bg-surface p-5"
            data-testid="demo-worker-register-card"
          >
            <h2 className="text-base font-bold text-ink">{t('common:demo.worker_setup_title')}</h2>
            <p className="mt-1 text-xs text-ink-soft">{t('common:demo.worker_setup_hint')}</p>
            <form onSubmit={(e) => void handleDemoWorkerSetup(e)} className="mt-4 space-y-3">
              <FormField
                id="demo-worker-name"
                label={t('common:demo.worker_name')}
                value={demoName}
                onChange={(e) => setDemoName(e.target.value)}
                required
              />
              <FormField
                id="demo-worker-pin"
                label={t('common:demo.worker_pin')}
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={demoPin}
                onChange={(e) => setDemoPin(e.target.value)}
                required
              />
              {demoError ? <ErrorState message={demoError} /> : null}
              <button
                type="submit"
                data-testid="demo-worker-register-submit"
                className="min-h-[48px] w-full rounded-input border border-brand bg-paper px-4 py-2 font-semibold text-brand"
              >
                {t('common:demo.worker_submit')}
              </button>
            </form>
          </div>
        ) : null}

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
