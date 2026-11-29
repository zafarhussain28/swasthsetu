import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function LoadingState({ label }: { label?: string }) {
  const { t } = useTranslation('common');
  return (
    <div
      className="flex min-h-[120px] items-center justify-center gap-2 rounded-panel border border-line bg-surface p-6 text-ink-soft"
      role="status"
      data-testid="loading-state"
    >
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      <span>{label ?? t('states.loading')}</span>
    </div>
  );
}

export function EmptyState({ title, hint }: { title?: string; hint?: string }) {
  const { t } = useTranslation('common');
  return (
    <div
      className="flex flex-col items-center justify-center rounded-panel border border-line bg-surface p-8 text-center"
      data-testid="empty-state"
    >
      <Inbox className="h-8 w-8 text-ink-soft" aria-hidden="true" />
      <h3 className="mt-3 text-lg font-semibold text-ink">{title ?? t('states.empty_title')}</h3>
      <p className="mt-1 text-sm text-ink-soft">{hint ?? t('states.empty_hint')}</p>
    </div>
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation('common');
  return (
    <div
      role="alert"
      className="rounded-panel border border-triage-red/40 bg-triage-red-bg p-5"
      data-testid="error-state"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-triage-red" aria-hidden="true" />
        <div>
          <h3 className="font-semibold text-triage-red">{title ?? t('states.error_title')}</h3>
          <p className="mt-1 text-sm text-ink">{message}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 min-h-[48px] rounded-input border border-triage-red/40 bg-surface px-4 py-2 text-sm font-medium text-triage-red"
            >
              {t('actions.retry')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
