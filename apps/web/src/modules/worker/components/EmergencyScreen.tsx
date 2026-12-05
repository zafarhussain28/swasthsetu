import {
  AlertTriangle,
  Building2,
  MapPin,
  OctagonAlert,
  Phone,
  RefreshCw,
  Share2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TriageOutput } from '@swasthsetu/shared';
import { SafetyBanner } from '../../../core/ui';
import { offlineDb } from '../offline/db';
import {
  buildEmergencySharePayload,
  persistEmergencyActivation,
  recordEmergencyShareAudit,
  recordFalseAlarmCancel,
  selectWaitingInstructions,
  type EmergencyActivationInput,
  type FalseAlarmReasonCode,
} from '../offline/emergencyHelpers';
import {
  findNearestPhc,
  rankEmergencyFacilities,
  type RankedFacilityItem,
} from '../offline/facilityRanking';
import { TRIAGE_RULES } from '../offline/triageConfig';
import type {
  FacilityRecord,
  OfflinePatientRecord,
  VillageRecord,
  VitalsDraftState,
} from '../offline/types';

function summarizeKeyVitals(
  vitals: VitalsDraftState | null | undefined,
  triageResult: TriageOutput | null,
): string {
  const parts: string[] = [];
  if (vitals) {
    if (vitals.spo2) parts.push(`SpO2 ${vitals.spo2}%`);
    if (vitals.sbp || vitals.dbp) parts.push(`BP ${vitals.sbp || '?'}/${vitals.dbp || '?'}`);
    if (vitals.pulse) parts.push(`HR ${vitals.pulse}`);
    if (vitals.resp_rate) parts.push(`RR ${vitals.resp_rate}`);
    if (vitals.temp_value) parts.push(`Temp ${vitals.temp_value}°${vitals.temp_unit}`);
    if (vitals.consciousness && vitals.consciousness !== 'alert') {
      parts.push(`AVPU ${vitals.consciousness}`);
    }
  } else if (triageResult && triageResult.news2_score !== null) {
    parts.push(`NEWS2 ${triageResult.news2_score}`);
  }
  return parts.join(', ');
}

export function EmergencyScreen({
  episodeId,
  patient,
  triageResult,
  vitalsSnapshot = null,
  villageName,
  isManual,
  persistFn = persistEmergencyActivation,
  availablePatients = [],
  onLinkPatient,
  onExit,
}: {
  episodeId: string;
  patient: OfflinePatientRecord | null;
  triageResult: TriageOutput | null;
  vitalsSnapshot?: VitalsDraftState | null;
  villageName: string | null;
  isManual: boolean;
  persistFn?: (input: EmergencyActivationInput) => Promise<void>;
  availablePatients?: readonly OfflinePatientRecord[];
  onLinkPatient?: (patient: OfflinePatientRecord) => void;
  onExit: () => void;
}) {
  const { t } = useTranslation(['worker', 'triage', 'common']);

  // B2: Render synchronously from in-memory props; Dexie/outbox writes happen AFTER render.
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saving');
  const retryTimerRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);

  const [facilities, setFacilities] = useState<FacilityRecord[]>([]);
  const [villages, setVillages] = useState<VillageRecord[]>([]);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationMode, setLocationMode] = useState<'gps' | 'village' | 'none'>('none');

  const [shareOpen, setShareOpen] = useState(false);
  const [shareDone, setShareDone] = useState(false);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState<FalseAlarmReasonCode>('false_alarm');
  const [cancelNotes, setCancelNotes] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const [selectedLinkPatientId, setSelectedLinkPatientId] = useState('');

  const effectiveVillage = patient?.village ?? villageName;

  const runPersist = useCallback(async () => {
    setSaveState('saving');
    try {
      await persistFn({
        episodeId,
        patient,
        triageResult,
        villageName: effectiveVillage,
        isManual,
      });
      setSaveState('saved');
      attemptsRef.current = 0;
    } catch {
      setSaveState('error');
      attemptsRef.current += 1;
      const delayMs = Math.min(8000, 1000 * attemptsRef.current);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        void runPersist();
      }, delayMs);
    }
  }, [episodeId, patient, triageResult, effectiveVillage, isManual, persistFn]);

  useEffect(() => {
    void runPersist();
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, [runPersist]);

  // Read cached facilities & villages + start non-blocking GPS lookup cleanly after render.
  useEffect(() => {
    void Promise.all([offlineDb.facilities.toArray(), offlineDb.villages.toArray()])
      .then(([facs, vils]) => {
        setFacilities(facs);
        setVillages(vils);
      })
      .catch(() => {
        setFacilities([]);
        setVillages([]);
      });

    if (typeof navigator !== 'undefined' && navigator.geolocation?.getCurrentPosition) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          setLocationMode('gps');
        },
        () => {
          // GPS denied/unavailable: cleanly fall back to village without blocking.
        },
        { timeout: 2000, maximumAge: 60_000 },
      );
    }
  }, []);

  const villageMatch = useMemo(() => {
    if (!effectiveVillage) return null;
    const norm = effectiveVillage.trim().toLowerCase();
    return villages.find((v) => v.name.toLowerCase() === norm) ?? null;
  }, [effectiveVillage, villages]);

  const effectiveCoords = useMemo(() => {
    if (gpsCoords) return gpsCoords;
    if (villageMatch) return { lat: villageMatch.lat, lng: villageMatch.lng };
    return null;
  }, [gpsCoords, villageMatch]);

  useEffect(() => {
    if (gpsCoords) {
      setLocationMode('gps');
    } else if (villageMatch) {
      setLocationMode('village');
    } else {
      setLocationMode('none');
    }
  }, [gpsCoords, villageMatch]);

  const emergencyFacilities = useMemo<RankedFacilityItem[]>(
    () => rankEmergencyFacilities(facilities, effectiveCoords),
    [facilities, effectiveCoords],
  );
  const nearestPhc = useMemo<RankedFacilityItem | null>(
    () => findNearestPhc(facilities, effectiveCoords),
    [facilities, effectiveCoords],
  );

  const waitingInfo = useMemo(() => selectWaitingInstructions(triageResult), [triageResult]);

  const ambulanceNum = TRIAGE_RULES.emergency_numbers.ambulance;
  const unifiedNum = TRIAGE_RULES.emergency_numbers.unified;

  const mainReasonStrings = useMemo(() => {
    if (!triageResult) return [];
    return triageResult.reasons
      .slice(0, 3)
      .map((r) =>
        t(
          `triage:${r.reason_key.replace(/^triage\./, '')}`,
          r.params as Record<string, string | number>,
        ),
      );
  }, [triageResult, t]);

  // Strict non-PHI share preview string (B6).
  const sharePreviewText = useMemo(
    () =>
      buildEmergencySharePayload({
        levelLabel: triageResult ? t(`triage:band.${triageResult.level}`) : t('worker:emergency.manual_title'),
        ageBand: triageResult
          ? t(`worker:danger.pathway_${triageResult.primary_pathway}`)
          : t('worker:emergency.unknown_age_band'),
        mainReasons: mainReasonStrings,
        keyVitalsSummary: summarizeKeyVitals(vitalsSnapshot, triageResult),
        villageName: effectiveVillage,
      }),
    [triageResult, mainReasonStrings, vitalsSnapshot, effectiveVillage, t],
  );

  const handleConfirmShare = async () => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: t('worker:emergency.share_title'),
          text: sharePreviewText,
        });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(sharePreviewText);
      }
    } catch {
      // User cancelled OS share sheet or clipboard restricted; still audit attempt if confirmed.
    }
    await recordEmergencyShareAudit(episodeId, effectiveVillage);
    setShareDone(true);
    setShareOpen(false);
  };

  const handleConfirmFalseAlarm = async () => {
    if (cancelReason === 'other' && !cancelNotes.trim()) return;
    setCancelling(true);
    try {
      await recordFalseAlarmCancel({
        episodeId,
        reasonCode: cancelReason,
        notes: cancelNotes,
      });
      setCancelOpen(false);
      onExit();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="emergency-screen">
      {/* Full-width emergency banner */}
      <section
        role="alert"
        className="rounded-panel bg-triage-red p-5 text-white shadow-sm"
        data-testid="emergency-red-banner"
      >
        <div className="flex items-start gap-3">
          <OctagonAlert className="mt-0.5 h-8 w-8 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold tracking-wide">
              {t('triage:band.RED')}
            </h1>
            <p className="mt-1 text-sm font-medium opacity-95">
              {isManual && !triageResult
                ? t('worker:emergency.manual_subtitle')
                : t('triage:urgency.immediate')}
            </p>
            {mainReasonStrings.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {mainReasonStrings.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </section>

      <SafetyBanner />

      {/* B2: Non-blocking save failure warning */}
      {saveState === 'error' ? (
        <div
          role="alert"
          data-testid="emergency-save-warning"
          className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-triage-yellow bg-triage-yellow-bg p-3 text-sm font-semibold text-triage-yellow"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('worker:emergency.save_warning')}</span>
          </div>
          <button
            type="button"
            onClick={() => void runPersist()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-triage-yellow bg-surface px-3 py-1 text-xs font-bold text-ink"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('common:actions.retry')}</span>
          </button>
        </div>
      ) : null}

      {/* B4: 108 & 112 tel: buttons + visible text numbers from config */}
      <section className="grid grid-cols-2 gap-3" aria-label={t('worker:emergency.call_section_label')}>
        <a
          href={`tel:${ambulanceNum}`}
          data-testid="emergency-call-108"
          className="flex min-h-[64px] flex-col items-center justify-center rounded-panel bg-triage-red px-4 py-3 text-center text-white shadow-sm"
        >
          <span className="flex items-center gap-2 text-lg font-extrabold">
            <Phone className="h-5 w-5" aria-hidden="true" />
            <span>{t('worker:emergency.call_num', { num: ambulanceNum })}</span>
          </span>
          <span className="tabular-nums text-xs opacity-95">{ambulanceNum}</span>
        </a>

        <a
          href={`tel:${unifiedNum}`}
          data-testid="emergency-call-112"
          className="flex min-h-[64px] flex-col items-center justify-center rounded-panel bg-triage-red px-4 py-3 text-center text-white shadow-sm"
        >
          <span className="flex items-center gap-2 text-lg font-extrabold">
            <Phone className="h-5 w-5" aria-hidden="true" />
            <span>{t('worker:emergency.call_num', { num: unifiedNum })}</span>
          </span>
          <span className="tabular-nums text-xs opacity-95">{unifiedNum}</span>
        </a>
      </section>

      {/* B5: Conservative clinician_review:pending waiting instructions */}
      <section
        className="space-y-2 rounded-panel border border-line bg-surface p-4"
        data-testid="emergency-waiting-instructions"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">
            {t('worker:emergency.waiting_title')}
          </h2>
          <span className="rounded-chip border border-line bg-paper px-2 py-0.5 text-xs font-medium text-ink-soft">
            {t('worker:emergency.review_pending_tag')}
          </span>
        </div>
        {waitingInfo.restrictedSnakebiteOrPoisoning ? (
          <p
            className="rounded-input border border-triage-red/30 bg-triage-red-bg p-3 text-base font-bold text-triage-red"
            data-testid="waiting-snakebite-poison-only"
          >
            {t('worker:emergency.instr_snakebite_poisoning_only', { ambulance: ambulanceNum })}
          </p>
        ) : (
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink">
            {waitingInfo.keys.map((key) => (
              <li key={key}>{t(`worker:emergency.${key}`)}</li>
            ))}
          </ul>
        )}
      </section>

      {/* B3: Facilities selection per docs/05 §9 */}
      <section
        className="space-y-3 rounded-panel border border-line bg-surface p-4"
        data-testid="emergency-facilities-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">
            {t('worker:emergency.nearest_emergency_title')}
          </h2>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-soft" data-testid="emergency-location-badge">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(`worker:emergency.loc_${locationMode}`, { village: effectiveVillage ?? '' })}</span>
          </span>
        </div>

        {locationMode === 'none' ? (
          <div
            className="rounded-input border border-triage-yellow bg-triage-yellow-bg p-3 text-sm font-medium text-triage-yellow"
            data-testid="emergency-no-location-msg"
          >
            {t('worker:emergency.no_location_call_only', {
              ambulance: ambulanceNum,
              unified: unifiedNum,
            })}
          </div>
        ) : emergencyFacilities.length === 0 ? (
          <div
            className="rounded-input border border-triage-yellow bg-triage-yellow-bg p-3 text-sm font-medium text-triage-yellow"
            data-testid="emergency-no-cached-facilities"
          >
            {t('worker:emergency.no_cached_facilities', {
              ambulance: ambulanceNum,
              unified: unifiedNum,
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {emergencyFacilities.map((item) => {
              const { facility: f, distanceKm, ageDays, isStale } = item;
              return (
                <div
                  key={f.id}
                  data-testid={`emergency-facility-${f.id}`}
                  data-available={f.available ? 'true' : 'false'}
                  className={`rounded-panel border p-3.5 ${
                    f.available
                      ? 'border-line bg-paper text-ink'
                      : 'border-line bg-paper/50 text-ink-soft opacity-65'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-bold">{f.name}</div>
                      <div className="mt-0.5 text-xs text-ink-soft">
                        {f.type} · {f.hours}
                        {distanceKm !== null
                          ? ` · ${t('worker:emergency.approx_km', { km: distanceKm })}`
                          : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {!f.available ? (
                        <span
                          className="rounded-chip border border-triage-red/40 bg-triage-red-bg px-2 py-0.5 text-xs font-bold text-triage-red"
                          data-testid={`facility-unavailable-${f.id}`}
                        >
                          {t('worker:emergency.reported_unavailable')}
                        </span>
                      ) : null}
                      {isStale ? (
                        <span
                          className="rounded-chip border border-triage-yellow/40 bg-triage-yellow-bg px-2 py-0.5 text-xs font-bold text-triage-yellow"
                          data-testid={`facility-stale-${f.id}`}
                        >
                          {t('worker:emergency.stale_verified', { days: ageDays })}
                        </span>
                      ) : (
                        <span className="rounded-chip border border-line bg-surface px-2 py-0.5 text-xs text-ink-soft">
                          {t('worker:emergency.verified_days_ago', { days: ageDays })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <a
                      href={`tel:${f.phone}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-brand"
                    >
                      <Phone className="h-4 w-4" aria-hidden="true" />
                      <span className="tabular-nums">{f.phone}</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Second card: Nearest PHC with phone number */}
        {locationMode !== 'none' && nearestPhc ? (
          <div
            className="rounded-panel border border-line bg-paper p-3.5"
            data-testid="emergency-nearest-phc"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-brand">
              <Building2 className="h-4 w-4" aria-hidden="true" />
              <span>{t('worker:emergency.nearest_phc_label')}</span>
            </div>
            <div className="mt-1 font-semibold text-ink">{nearestPhc.facility.name}</div>
            <div className="mt-0.5 text-xs text-ink-soft">
              {nearestPhc.facility.hours}
              {nearestPhc.distanceKm !== null
                ? ` · ${t('worker:emergency.approx_km', { km: nearestPhc.distanceKm })}`
                : ''}
            </div>
            <a
              href={`tel:${nearestPhc.facility.phone}`}
              className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-brand"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span className="tabular-nums">{nearestPhc.facility.phone}</span>
            </a>
          </div>
        ) : null}
      </section>

      {/* B1: Optional link patient when opened manually with no patient */}
      {!patient && availablePatients.length > 0 && onLinkPatient ? (
        <section className="space-y-2 rounded-panel border border-line bg-surface p-4" data-testid="emergency-link-patient-box">
          <label htmlFor="link-patient-select" className="text-sm font-bold text-ink">
            {t('worker:emergency.optional_link_patient')}
          </label>
          <div className="flex flex-wrap gap-2">
            <select
              id="link-patient-select"
              value={selectedLinkPatientId}
              onChange={(e) => setSelectedLinkPatientId(e.target.value)}
              className="min-h-[48px] flex-1 rounded-input border border-line bg-paper px-3 py-2 text-sm text-ink"
            >
              <option value="">{t('worker:emergency.choose_patient_placeholder')}</option>
              {availablePatients.map((p) => (
                <option key={p.client_patient_id} value={p.client_patient_id}>
                  {p.name} ({p.village})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedLinkPatientId}
              onClick={() => {
                const match = availablePatients.find(
                  (p) => p.client_patient_id === selectedLinkPatientId,
                );
                if (match) onLinkPatient(match);
              }}
              className="min-h-[48px] rounded-input bg-brand px-4 py-2 text-sm font-semibold text-brand-ink disabled:opacity-50"
            >
              {t('worker:emergency.link_patient_btn')}
            </button>
          </div>
        </section>
      ) : null}

      {/* B6 Share + B7 False-alarm cancel */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          data-testid="emergency-share-btn"
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-input border border-line bg-surface px-4 py-2 text-sm font-bold text-brand"
        >
          <Share2 className="h-4 w-4" aria-hidden="true" />
          <span>{t('worker:emergency.share_btn')}</span>
        </button>

        <button
          type="button"
          onClick={() => setCancelOpen(true)}
          data-testid="emergency-false-alarm-btn"
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-input border border-line bg-surface px-4 py-2 text-sm font-bold text-triage-red"
        >
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <span>{t('worker:emergency.false_alarm_btn')}</span>
        </button>
      </div>

      {shareDone ? (
        <p className="text-sm font-semibold text-triage-green" role="status" data-testid="share-audit-done">
          {t('worker:emergency.share_logged')}
        </p>
      ) : null}

      {/* B6 Explicit Share Preview Modal */}
      {shareOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('worker:emergency.share_preview_title')}
          data-testid="share-preview-dialog"
          className="space-y-3 rounded-panel border-2 border-brand bg-surface p-4 shadow-md"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">
              {t('worker:emergency.share_preview_title')}
            </h3>
            <button
              type="button"
              onClick={() => setShareOpen(false)}
              aria-label={t('common:actions.cancel')}
              className="min-h-[44px] min-w-[44px] rounded-input border border-line p-2 text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p className="rounded-input border border-triage-yellow bg-triage-yellow-bg p-2.5 text-xs font-semibold text-triage-yellow">
            {t('worker:emergency.share_warning')}
          </p>
          <pre
            className="whitespace-pre-wrap rounded-input border border-line bg-paper p-3 text-xs text-ink"
            data-testid="share-preview-text"
          >
            {sharePreviewText}
          </pre>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleConfirmShare()}
              data-testid="confirm-share-btn"
              className="min-h-[48px] rounded-input bg-brand px-4 py-2 text-sm font-bold text-brand-ink"
            >
              {t('worker:emergency.confirm_share_btn')}
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(false)}
              className="min-h-[48px] rounded-input border border-line bg-paper px-4 py-2 text-sm font-medium text-ink"
            >
              {t('common:actions.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      {/* B7 False-Alarm Cancel Confirmation Modal */}
      {cancelOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('worker:emergency.false_alarm_dialog_title')}
          data-testid="false-alarm-dialog"
          className="space-y-3 rounded-panel border-2 border-triage-red bg-surface p-4 shadow-md"
        >
          <h3 className="text-base font-bold text-triage-red">
            {t('worker:emergency.false_alarm_dialog_title')}
          </h3>
          <p className="text-xs text-ink-soft">{t('worker:emergency.false_alarm_audit_note')}</p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="false-alarm-reason" className="text-sm font-semibold text-ink">
              {t('worker:emergency.false_alarm_reason_label')}
            </label>
            <select
              id="false-alarm-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value as FalseAlarmReasonCode)}
              className="min-h-[48px] rounded-input border border-line bg-paper px-3 py-2 text-sm text-ink"
            >
              <option value="false_alarm">{t('worker:emergency.reason_false_alarm')}</option>
              <option value="duplicate">{t('worker:emergency.reason_duplicate')}</option>
              <option value="patient_left">{t('worker:emergency.reason_patient_left')}</option>
              <option value="other">{t('worker:emergency.reason_other')}</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="false-alarm-notes" className="text-sm font-semibold text-ink">
              {t('worker:emergency.false_alarm_notes_label')}
            </label>
            <textarea
              id="false-alarm-notes"
              rows={2}
              value={cancelNotes}
              onChange={(e) => setCancelNotes(e.target.value)}
              placeholder={t('worker:emergency.false_alarm_notes_placeholder')}
              className="rounded-input border border-line bg-paper p-2.5 text-sm text-ink"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={cancelling || (cancelReason === 'other' && !cancelNotes.trim())}
              onClick={() => void handleConfirmFalseAlarm()}
              data-testid="confirm-false-alarm-btn"
              className="min-h-[48px] rounded-input bg-triage-red px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {t('worker:emergency.confirm_false_alarm_btn')}
            </button>
            <button
              type="button"
              onClick={() => setCancelOpen(false)}
              className="min-h-[48px] rounded-input border border-line bg-paper px-4 py-2 text-sm font-medium text-ink"
            >
              {t('common:actions.back')}
            </button>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={onExit}
        data-testid="emergency-return-home-btn"
        className="min-h-[48px] w-full rounded-input border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink"
      >
        {t('worker:result.finish_btn')}
      </button>
    </div>
  );
}
