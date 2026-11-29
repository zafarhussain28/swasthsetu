import { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';

interface HealthStatus {
  status: string;
  db: string;
  asr_mode: string;
}

function SkeletonHome() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkCount, setCheckCount] = useState(0);

  useEffect(() => {
    let active = true;
    const loadHealth = async () => {
      try {
        const res = await fetch('/api/v1/healthz');
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as HealthStatus;
        if (active) {
          setHealth(data);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setHealth(null);
          setError(err instanceof Error ? err.message : 'Unable to reach API');
        }
      }
    };
    void loadHealth();
    return () => {
      active = false;
    };
  }, [checkCount]);

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="rounded-panel border border-line bg-surface p-6">
        <h1 className="text-2xl font-bold text-ink">SwasthSetu</h1>
        <p className="mt-2 text-ink-soft">
          Offline-first rural care-completion prototype (SIH26133). Not a medical device.
        </p>
        <div className="mt-6 rounded-panel border border-line bg-paper p-4" data-testid="health-card">
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm font-medium text-ink-soft">System health</div>
            <button
              type="button"
              onClick={() => setCheckCount((c) => c + 1)}
              className="rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-brand hover:bg-paper"
              data-testid="health-retry"
            >
              Recheck
            </button>
          </div>
          {health ? (
            <p className="mt-1 font-semibold text-triage-green" data-testid="health-ok">
              API: {health.status} | DB: {health.db} | ASR: {health.asr_mode}
            </p>
          ) : error ? (
            <p className="mt-1 font-semibold text-triage-red" data-testid="health-error">
              Offline or API unreachable ({error})
            </p>
          ) : (
            <p className="mt-1 text-ink-soft" data-testid="health-loading">
              Checking API...
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="*" element={<SkeletonHome />} />
    </Routes>
  );
}
