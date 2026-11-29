import { useTranslation } from 'react-i18next';
import { usePwaLifecycle } from './usePwaLifecycle';

export function SwUpdateBanner({ intakeInProgress }: { intakeInProgress: boolean }) {
  const { t } = useTranslation('worker');
  const { needRefresh, applyUpdate, dismissUpdate } = usePwaLifecycle(intakeInProgress);

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      data-testid="sw-update-banner"
      className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-brand/30 bg-surface px-4 py-3 text-sm text-ink shadow-sm"
    >
      <span>{t('pwa.update_available')}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void applyUpdate()}
          className="min-h-[48px] rounded-input bg-brand px-4 py-2 font-semibold text-brand-ink"
        >
          {t('pwa.apply_update')}
        </button>
        <button
          type="button"
          onClick={dismissUpdate}
          className="min-h-[48px] rounded-input border border-line bg-paper px-3 py-2 font-medium text-ink"
        >
          {t('pwa.dismiss_update')}
        </button>
      </div>
    </div>
  );
}
