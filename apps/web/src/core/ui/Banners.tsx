import { AlertCircle, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function SafetyBanner() {
  const { t } = useTranslation('triage');
  return (
    <div
      role="note"
      className="flex items-center gap-2 rounded-panel border border-info/30 bg-surface px-4 py-2.5 text-sm font-medium text-info"
      data-testid="safety-banner"
    >
      <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t('banner.decision_support')}</span>
    </div>
  );
}

export function TranscriptBanner() {
  const { t } = useTranslation('doctor');
  return (
    <div
      role="note"
      className="flex items-center gap-2 rounded-panel border border-triage-yellow/40 bg-triage-yellow-bg px-3 py-2 text-sm font-medium text-triage-yellow"
      data-testid="transcript-banner"
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t('queue.transcript_label')}</span>
    </div>
  );
}
