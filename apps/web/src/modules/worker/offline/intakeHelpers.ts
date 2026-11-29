import type { AudioLang, RawTriageInputs, VitalField } from '@swasthsetu/shared';
import { createClientUuid } from './db';
import { patientToTriageAgeFields } from './patients';
import type { IntakeDraftRecord, OfflinePatientRecord, VitalsDraftState } from './types';

export const EMPTY_VITALS: VitalsDraftState = {
  pulse: '',
  sbp: '',
  dbp: '',
  spo2: '',
  temp_value: '',
  temp_unit: 'C',
  resp_rate: '',
  consciousness: null,
  on_supplemental_o2: false,
  not_measured: {},
};

export function createInitialIntakeDraft(patient: OfflinePatientRecord): IntakeDraftRecord {
  const defaultAudioLang: AudioLang =
    patient.preferred_lang === 'hi' || patient.preferred_lang === 'te'
      ? patient.preferred_lang
      : 'unknown';

  return {
    id: createClientUuid(),
    client_episode_id: createClientUuid(),
    client_patient_id: patient.client_patient_id,
    step: 1,
    intake_status: 'draft',
    consent_choice: patient.consent_choice,
    audio_lang: defaultAudioLang,
    symptoms: [],
    complaint_notes: '',
    danger_signs: {},
    vitals: { ...EMPTY_VITALS, not_measured: {} },
    updated_at: new Date().toISOString(),
  };
}

function parseSafeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(n) ? n : null;
}

function parseSafeTempOneDecimal(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return n.toFixed(1);
}

export function buildTriageInputsFromDraft(
  patient: OfflinePatientRecord,
  draft: IntakeDraftRecord,
): RawTriageInputs {
  const ageFields = patientToTriageAgeFields(patient);
  const notMeasured = Object.keys(draft.vitals.not_measured) as VitalField[];
  const tempNormalized = draft.vitals.not_measured.temp_dc
    ? null
    : parseSafeTempOneDecimal(draft.vitals.temp_value);

  return {
    ...ageFields,
    sex: patient.sex,
    is_pregnant: patient.is_pregnant,
    postpartum_weeks: patient.postpartum_weeks,
    stage: 'A',
    symptoms: draft.symptoms,
    danger_signs: draft.danger_signs,
    not_measured: notMeasured,
    vitals: {
      pulse: draft.vitals.not_measured.pulse ? null : parseSafeInt(draft.vitals.pulse),
      sbp: draft.vitals.not_measured.sbp ? null : parseSafeInt(draft.vitals.sbp),
      dbp: draft.vitals.not_measured.dbp ? null : parseSafeInt(draft.vitals.dbp),
      spo2: draft.vitals.not_measured.spo2 ? null : parseSafeInt(draft.vitals.spo2),
      resp_rate: draft.vitals.not_measured.resp_rate
        ? null
        : parseSafeInt(draft.vitals.resp_rate),
      temp_c: draft.vitals.temp_unit === 'C' ? tempNormalized : null,
      temp_f: draft.vitals.temp_unit === 'F' ? tempNormalized : null,
      consciousness: draft.vitals.not_measured.consciousness
        ? null
        : draft.vitals.consciousness,
      on_supplemental_o2: draft.vitals.on_supplemental_o2,
    },
  };
}
