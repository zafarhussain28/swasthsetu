import { AlertOctagon, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TriageLevel } from '@swasthsetu/shared';
import { SafetyBanner } from '../../../core/ui';
import type { OfflinePatientRecord, OfflineTriageResultRecord } from '../offline/types';

const BAND_STYLES: Record<TriageLevel, string> = {
  RED: 'bg-triage-red text-white',
  YELLOW: 'bg-triage-yellow-band text-ink',
  GREEN: 'bg-triage-green text-white',
};

const BAND_ICONS = {
  RED: AlertOctagon,
  YELLOW: AlertTriangle,
  GREEN: CheckCircle2,
} as const;

export function TriageResultScreen({
  patient,
  record,
  onOpenEmergency,
  onDone,
}: {
  patient: OfflinePatientRecord;
  record: OfflineTriageResultRecord;
  onOpenEmergency: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation(['worker', 'triage']);
  const [showAllReasons, setShowAllReasons] = useState(false);

  const { result } = record;
  const Icon = BAND_ICONS[result.level];
  const reasons = showAllReasons ? result.reasons : result.reasons.slice(0, 5);

  return (
    <div className="space-y-4" data-testid="triage-result-screen">
      <div
        className={`rounded-panel p-5 ${BAND_STYLES[result.level]}`}
        role="region"
        aria-label={t(`triage:band.${result.level}`)}
        data-testid={`triage-band-${result.level}`}
      >
        <div className="flex items-center gap-3">
          <Icon className="h-8 w-8 shrink-0" aria-hidden="true" />
          <div>
            <div className="text-2xl font-extrabold tracking-wide">
              {t(`triage:band.${result.level}`)}
            </div>
            <div className="text-sm font-medium opacity-95">
              {t(`triage:urgency.${result.urgency}`)}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-sm font-medium opacity-95">
          <span>
            {patient.name} ({patient.village})
          </span>
          {result.news2_score !== null ? (
            <span className="tabular-nums">NEWS2: {result.news2_score}</span>
          ) : null}
        </div>
      </div>

      <SafetyBanner />

      {result.flags.includes('verify_reading') ? (
        <div
          role="alert"
          className="rounded-panel border border-triage-yellow bg-triage-yellow-bg p-4 text-sm font-semibold text-triage-yellow"
          data-testid="result-verify-reading-alert"
        >
          {t('worker:vitals.verify_reading_notice')}
        </div>
      ) : null}

      <section
        className="space-y-2 rounded-panel border border-line bg-surface p-4"
        data-fired-rule-ids={result.fired_rule_ids.join(',')}
      >
        <h2 className="text-base font-bold text-ink">{t('worker:result.reasons_title')}</h2>
        {reasons.length === 0 ? (
          <p className="text-sm text-ink-soft">{t('worker:result.no_alert_reasons')}</p>
        ) : (
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink" data-testid="triage-reasons-list">
            {reasons.map((r) => (
              <li key={`${r.rule_id}-${r.reason_key}`} data-rule-id={r.rule_id}>
                {t(
                  `triage:${r.reason_key.replace(/^triage\./, '')}`,
                  r.params as Record<string, string | number>,
                )}
              </li>
            ))}
          </ul>
        )}
        {result.reasons.length > 5 ? (
          <button
            type="button"
            onClick={() => setShowAllReasons((v) => !v)}
            className="min-h-[44px] text-sm font-semibold text-brand underline"
          >
            {showAllReasons
              ? t('worker:result.show_fewer_reasons')
              : t('worker:result.show_all_reasons', { count: result.reasons.length })}
          </button>
        ) : null}
      </section>

      <section className="space-y-2 rounded-panel border border-line bg-surface p-4">
        <h2 className="text-base font-bold text-ink">{t('worker:result.protocol_title')}</h2>
        <p className="text-sm leading-relaxed text-ink">
          {t(`worker:result.protocol_${result.level}`)}
        </p>
      </section>

      <div className="space-y-2.5">
        {result.level === 'RED' ? (
          <button
            type="button"
            onClick={onOpenEmergency}
            data-testid="open-emergency-btn"
            className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-input bg-triage-red px-4 py-3 text-base font-bold text-white"
          >
            <AlertOctagon className="h-5 w-5" aria-hidden="true" />
            <span>{t('worker:result.emergency_actions_btn')}</span>
          </button>
        ) : null}

        {result.level !== 'RED' ? (
          <button
            type="button"
            onClick={onDone}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-input border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            <span>{t('worker:result.reassess_hint')}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={onDone}
          data-testid="triage-done-btn"
          className="min-h-[48px] w-full rounded-input bg-brand px-4 py-3 text-base font-bold text-brand-ink"
        >
          {t('worker:result.finish_btn')}
        </button>
      </div>
    </div>
  );
}
