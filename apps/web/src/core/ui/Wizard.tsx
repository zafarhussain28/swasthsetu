import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface WizardProps {
  currentStep: number;
  steps: string[];
  onBack?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  children: ReactNode;
}

export function Wizard({
  currentStep,
  steps,
  onBack,
  onNext,
  nextLabel,
  nextDisabled = false,
  children,
}: WizardProps) {
  const { t } = useTranslation('common');
  const activeName = steps[currentStep - 1] ?? '';

  return (
    <section className="rounded-panel border border-line bg-surface p-5" data-testid="wizard">
      <div className="mb-4 border-b border-line pb-3">
        <div className="text-sm font-medium text-ink-soft">
          {t('states.wizard_step', { current: currentStep, total: steps.length })}
        </div>
        <h2 className="mt-1 text-lg font-semibold text-ink">{activeName}</h2>
      </div>
      <div>{children}</div>
      <div className="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
        {onBack && currentStep > 1 ? (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] rounded-input border border-line bg-paper px-4 py-2 font-medium text-ink"
          >
            {t('actions.back')}
          </button>
        ) : (
          <span />
        )}
        {onNext ? (
          <button
            type="button"
            disabled={nextDisabled}
            onClick={onNext}
            className="min-h-[48px] rounded-input bg-brand px-5 py-2 font-semibold text-brand-ink disabled:opacity-50"
          >
            {nextLabel ?? (currentStep === steps.length ? t('actions.submit') : t('actions.next'))}
          </button>
        ) : null}
      </div>
    </section>
  );
}
