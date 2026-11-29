import { AlertTriangle, Clock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConsciousnessLevel, Pathway, TriageOutput, VitalBounds, VitalField } from '@swasthsetu/shared';
import { FormField } from '../../../core/ui';
import { TRIAGE_RULES } from '../offline/triageConfig';
import type { NotMeasuredReason, VitalsDraftState } from '../offline/types';

const AVPU_OPTIONS: readonly ConsciousnessLevel[] = [
  'alert',
  'new_confusion',
  'voice',
  'pain',
  'unresponsive',
];

const NOT_MEASURED_REASONS: readonly NotMeasuredReason[] = [
  'device_missing',
  'uncooperative',
  'refused',
  'battery_dead',
];

function cToF(cStr: string): string {
  const c = Number.parseFloat(cStr);
  if (Number.isNaN(c)) return '';
  return (Math.round(((c * 9) / 5 + 32) * 10) / 10).toString();
}

function fToC(fStr: string): string {
  const f = Number.parseFloat(fStr);
  if (Number.isNaN(f)) return '';
  return (Math.round((((f - 32) * 5) / 9) * 10) / 10).toString();
}

export function VitalsStep({
  activePathways,
  vitals,
  onChange,
  provisionalResult,
}: {
  activePathways: readonly Pathway[];
  vitals: VitalsDraftState;
  onChange: (next: VitalsDraftState) => void;
  provisionalResult: TriageOutput;
}) {
  const { t } = useTranslation(['worker', 'triage']);
  const [rrTimerSec, setRrTimerSec] = useState<number | null>(null);
  const rrIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rrIntervalRef.current !== null) {
        window.clearInterval(rrIntervalRef.current);
      }
    };
  }, []);

  const toggleRrTimer = () => {
    if (rrIntervalRef.current !== null) {
      window.clearInterval(rrIntervalRef.current);
      rrIntervalRef.current = null;
      setRrTimerSec(null);
      return;
    }
    setRrTimerSec(30);
    rrIntervalRef.current = window.setInterval(() => {
      setRrTimerSec((prev) => {
        if (prev === null || prev <= 1) {
          if (rrIntervalRef.current !== null) {
            window.clearInterval(rrIntervalRef.current);
            rrIntervalRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const boundsByField = useMemo(() => {
    const map = new Map<string, VitalBounds>(
      Object.entries(TRIAGE_RULES.vital_validation.default_bounds),
    );
    if (activePathways.includes('neonate')) {
      map.set('resp_rate', TRIAGE_RULES.vital_validation.pathway_overrides.neonate.resp_rate);
    }
    return map;
  }, [activePathways]);

  const getFieldMessage = (
    field: VitalField,
    rawNumber: number | null,
  ): { error?: string; helper?: string } => {
    if (vitals.not_measured[field]) return {};
    if (rawNumber === null || Number.isNaN(rawNumber)) return {};
    const b = boundsByField.get(field);
    if (!b) return {};
    if (rawNumber < b.hard_min || rawNumber > b.hard_max) {
      return { error: t('triage:reason.invalid_vital_hard_block', { field }) };
    }
    if (
      (b.confirm_min !== null && rawNumber < b.confirm_min) ||
      (b.confirm_max !== null && rawNumber > b.confirm_max)
    ) {
      return { helper: t('triage:reason.confirm_vital_implausible', { field }) };
    }
    return {};
  };

  const tempDcNum = (() => {
    if (!vitals.temp_value.trim()) return null;
    const n = Number.parseFloat(vitals.temp_value);
    if (Number.isNaN(n)) return null;
    const c = vitals.temp_unit === 'F' ? ((n - 32) * 5) / 9 : n;
    return Math.round(c * 10);
  })();

  const setNotMeasured = (field: VitalField, checked: boolean) => {
    const nextMap = { ...vitals.not_measured };
    if (checked) {
      nextMap[field] = nextMap[field] ?? 'device_missing';
    } else {
      delete nextMap[field];
    }
    onChange({
      ...vitals,
      not_measured: nextMap,
      ...(field === 'pulse' && checked ? { pulse: '' } : {}),
      ...(field === 'sbp' && checked ? { sbp: '' } : {}),
      ...(field === 'dbp' && checked ? { dbp: '' } : {}),
      ...(field === 'spo2' && checked ? { spo2: '' } : {}),
      ...(field === 'temp_dc' && checked ? { temp_value: '' } : {}),
      ...(field === 'resp_rate' && checked ? { resp_rate: '' } : {}),
    });
  };

  const renderNotMeasured = (field: VitalField) => {
    const checked = Boolean(vitals.not_measured[field]);
    return (
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-ink-soft">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setNotMeasured(field, e.target.checked)}
            data-testid={`nm-${field}`}
            className="h-4 w-4 accent-brand"
          />
          <span>{t('worker:vitals.not_measured')}</span>
        </label>
        {checked ? (
          <select
            aria-label={`${field} ${t('worker:vitals.reason_label')}`}
            value={vitals.not_measured[field] ?? 'device_missing'}
            onChange={(e) =>
              onChange({
                ...vitals,
                not_measured: {
                  ...vitals.not_measured,
                  [field]: e.target.value as NotMeasuredReason,
                },
              })
            }
            className="min-h-[44px] rounded-input border border-line bg-paper px-2 text-sm text-ink"
          >
            {NOT_MEASURED_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`worker:vitals.nm_${r}`)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
    );
  };

  const parseIntOrNull = (s: string) => {
    if (!s.trim()) return null;
    const n = Number.parseInt(s, 10);
    return Number.isNaN(n) ? null : n;
  };

  const showProvisionalBanner = provisionalResult.level !== 'GREEN';

  return (
    <div className="space-y-4" data-testid="vitals-step">
      {showProvisionalBanner ? (
        <div
          role="alert"
          data-testid="provisional-triage-banner"
          className={`flex items-start gap-3 rounded-panel border p-4 font-semibold ${
            provisionalResult.level === 'RED'
              ? 'border-triage-red bg-triage-red-bg text-triage-red'
              : 'border-triage-yellow bg-triage-yellow-bg text-triage-yellow'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <div>
              {t('worker:vitals.provisional_prefix')}: {t(`triage:band.${provisionalResult.level}`)}
            </div>
            {provisionalResult.validation.confirm_prompts.length > 0 ? (
              <div className="mt-1 text-sm font-normal">
                {t('worker:vitals.verify_reading_notice')}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="rounded-panel border border-line bg-surface p-4">
        <FormField
          id="vital-pulse"
          label={t('worker:home.vitals_pulse')}
          unit="bpm"
          inputMode="numeric"
          value={vitals.pulse}
          disabled={Boolean(vitals.not_measured.pulse)}
          onChange={(e) => onChange({ ...vitals, pulse: e.target.value })}
          {...getFieldMessage('pulse', parseIntOrNull(vitals.pulse))}
        />
        {renderNotMeasured('pulse')}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-panel border border-line bg-surface p-4">
          <FormField
            id="vital-sbp"
            label={`${t('worker:home.vitals_bp')} (${t('worker:vitals.sbp_short')})`}
            unit="mmHg"
            inputMode="numeric"
            value={vitals.sbp}
            disabled={Boolean(vitals.not_measured.sbp)}
            onChange={(e) => onChange({ ...vitals, sbp: e.target.value })}
            {...getFieldMessage('sbp', parseIntOrNull(vitals.sbp))}
          />
          {renderNotMeasured('sbp')}
        </div>

        <div className="rounded-panel border border-line bg-surface p-4">
          <FormField
            id="vital-dbp"
            label={`${t('worker:home.vitals_bp')} (${t('worker:vitals.dbp_short')})`}
            unit="mmHg"
            inputMode="numeric"
            value={vitals.dbp}
            disabled={Boolean(vitals.not_measured.dbp)}
            onChange={(e) => onChange({ ...vitals, dbp: e.target.value })}
            {...getFieldMessage('dbp', parseIntOrNull(vitals.dbp))}
          />
          {renderNotMeasured('dbp')}
        </div>
      </div>

      <div className="rounded-panel border border-line bg-surface p-4">
        <FormField
          id="vital-spo2"
          label={t('worker:home.vitals_spo2')}
          unit="%"
          inputMode="numeric"
          value={vitals.spo2}
          disabled={Boolean(vitals.not_measured.spo2)}
          onChange={(e) => onChange({ ...vitals, spo2: e.target.value })}
          {...getFieldMessage('spo2', parseIntOrNull(vitals.spo2))}
        />
        <label className="mt-2 flex min-h-[44px] items-center gap-2 text-sm font-medium text-ink">
          <input
            type="checkbox"
            checked={vitals.on_supplemental_o2}
            onChange={(e) => onChange({ ...vitals, on_supplemental_o2: e.target.checked })}
            data-testid="vital-on-o2"
            className="h-4 w-4 accent-brand"
          />
          <span>{t('worker:vitals.on_oxygen')}</span>
        </label>
        {renderNotMeasured('spo2')}
      </div>

      <div className="rounded-panel border border-line bg-surface p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink-soft">{t('worker:vitals.temp_unit')}</span>
          <div className="inline-flex rounded-input border border-line bg-paper p-0.5">
            {(['C', 'F'] as const).map((unit) => (
              <button
                key={unit}
                type="button"
                aria-pressed={vitals.temp_unit === unit}
                data-testid={`temp-unit-${unit}`}
                onClick={() => {
                  if (vitals.temp_unit === unit) return;
                  const converted =
                    unit === 'F' ? cToF(vitals.temp_value) : fToC(vitals.temp_value);
                  onChange({ ...vitals, temp_unit: unit, temp_value: converted });
                }}
                className={`min-h-[44px] min-w-[48px] rounded-input px-3 text-sm font-semibold ${
                  vitals.temp_unit === unit ? 'bg-brand text-brand-ink' : 'text-ink'
                }`}
              >
                °{unit}
              </button>
            ))}
          </div>
        </div>
        <FormField
          id="vital-temp"
          label={t('worker:home.vitals_temp')}
          unit={`°${vitals.temp_unit}`}
          inputMode="decimal"
          value={vitals.temp_value}
          disabled={Boolean(vitals.not_measured.temp_dc)}
          onChange={(e) => onChange({ ...vitals, temp_value: e.target.value })}
          {...getFieldMessage('temp_dc', tempDcNum)}
        />
        {renderNotMeasured('temp_dc')}
      </div>

      <div className="rounded-panel border border-line bg-surface p-4">
        <FormField
          id="vital-rr"
          label={t('worker:home.vitals_rr')}
          unit="/min"
          inputMode="numeric"
          helper={t('worker:vitals.rr_helper')}
          value={vitals.resp_rate}
          disabled={Boolean(vitals.not_measured.resp_rate)}
          onChange={(e) => onChange({ ...vitals, resp_rate: e.target.value })}
          {...getFieldMessage('resp_rate', parseIntOrNull(vitals.resp_rate))}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={toggleRrTimer}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-input border border-line bg-paper px-3 py-1.5 text-sm font-semibold text-brand"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            <span>
              {rrTimerSec !== null && rrTimerSec > 0
                ? t('worker:vitals.rr_countdown', { sec: rrTimerSec })
                : t('worker:vitals.rr_start_timer')}
            </span>
          </button>
          {rrTimerSec === 0 ? (
            <span className="text-sm font-semibold text-triage-green" role="status">
              {t('worker:vitals.rr_timer_done')}
            </span>
          ) : null}
        </div>
        {renderNotMeasured('resp_rate')}
      </div>

      <div className="rounded-panel border border-line bg-surface p-4">
        <div className="mb-2 text-base font-medium text-ink">{t('worker:vitals.consciousness')}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {AVPU_OPTIONS.map((opt) => {
            const active = vitals.consciousness === opt;
            const alertDanger = opt !== 'alert';
            return (
              <button
                key={opt}
                type="button"
                aria-pressed={active}
                data-testid={`avpu-${opt}`}
                onClick={() => onChange({ ...vitals, consciousness: opt })}
                className={`min-h-[48px] rounded-input border px-3 py-2 text-left text-sm font-semibold ${
                  active
                    ? alertDanger
                      ? 'border-triage-red bg-triage-red-bg text-triage-red'
                      : 'border-triage-green bg-triage-green-bg text-triage-green'
                    : 'border-line bg-paper text-ink'
                }`}
              >
                {t(`worker:vitals.avpu_${opt}`)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
