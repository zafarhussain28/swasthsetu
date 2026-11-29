import type { Sex, SupportedLang } from '@swasthsetu/shared';
import { createClientUuid, enqueueOutboxEvent, type SwasthSetuOfflineDB } from './db';
import type { ConsentChoice, OfflinePatientRecord, PhoneOwner } from './types';

export interface PatientRegistrationInput {
  name: string;
  sex: Sex;
  age_value: number;
  age_unit: 'days' | 'months' | 'years';
  village: string;
  phone: string;
  phone_owner: PhoneOwner;
  shared_phone: boolean;
  preferred_lang: SupportedLang;
  allergies: string;
  is_pregnant: boolean;
  postpartum_weeks: number | null;
}

function normText(v: string): string {
  return v.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normPhone(v: string): string {
  return v.replace(/\D/g, '').slice(-10);
}

/**
 * Finds local duplicate candidates based on exact phone digits or same name+village.
 */
export function findPatientDuplicates(
  existing: readonly OfflinePatientRecord[],
  draft: Pick<PatientRegistrationInput, 'name' | 'village' | 'phone'>,
): OfflinePatientRecord[] {
  const nName = normText(draft.name);
  const nVillage = normText(draft.village);
  const nPhone = normPhone(draft.phone);

  if (!nName && !nPhone) return [];

  return existing.filter((p) => {
    const phoneMatch = nPhone.length >= 6 && normPhone(p.phone) === nPhone;
    const pName = normText(p.name);
    const nameMatch =
      nName.length >= 2 &&
      (pName === nName || pName.startsWith(nName) || nName.startsWith(pName));
    const villageMatch = !nVillage || normText(p.village) === nVillage;
    return phoneMatch || (nameMatch && villageMatch);
  });
}

export async function registerPatientOffline(
  db: SwasthSetuOfflineDB,
  input: PatientRegistrationInput,
): Promise<OfflinePatientRecord> {
  const now = new Date().toISOString();
  const patient: OfflinePatientRecord = {
    client_patient_id: createClientUuid(),
    server_id: null,
    name: input.name.normalize('NFC').trim(),
    sex: input.sex,
    age_value: input.age_value,
    age_unit: input.age_unit,
    village: input.village.normalize('NFC').trim(),
    phone: input.phone.trim(),
    phone_owner: input.phone_owner,
    shared_phone: input.shared_phone,
    preferred_lang: input.preferred_lang,
    allergies: input.allergies.normalize('NFC').trim(),
    is_pregnant: input.is_pregnant,
    postpartum_weeks: input.postpartum_weeks,
    consent_choice: null,
    consent_recorded_at: null,
    created_at: now,
    updated_at: now,
  };

  await db.transaction('rw', [db.patients, db.outbox], async () => {
    await db.patients.put(patient);
    await enqueueOutboxEvent(db, {
      type: 'patient_registered',
      entity_id: patient.client_patient_id,
      priority: 3,
      payload: {
        client_patient_id: patient.client_patient_id,
        name: patient.name,
        sex: patient.sex,
        age_value: patient.age_value,
        age_unit: patient.age_unit,
        village: patient.village,
        phone_owner: patient.phone_owner,
        shared_phone: patient.shared_phone,
        preferred_lang: patient.preferred_lang,
        is_pregnant: patient.is_pregnant,
        postpartum_weeks: patient.postpartum_weeks,
      },
      device_time: now,
    });
  });

  return patient;
}

export async function recordPatientConsentOffline(
  db: SwasthSetuOfflineDB,
  patientId: string,
  choice: ConsentChoice,
  consentLang: SupportedLang,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', [db.patients, db.outbox], async () => {
    await db.patients.update(patientId, {
      consent_choice: choice,
      consent_recorded_at: now,
      updated_at: now,
    });
    await enqueueOutboxEvent(db, {
      type: 'consent_recorded',
      entity_id: patientId,
      priority: 3,
      payload: {
        client_patient_id: patientId,
        consent_choice: choice,
        consent_lang: consentLang,
      },
      device_time: now,
    });
  });
}

export function patientToTriageAgeFields(patient: OfflinePatientRecord): {
  age_days?: number;
  age_months?: number;
  age_years?: number;
} {
  if (patient.age_unit === 'days') return { age_days: patient.age_value };
  if (patient.age_unit === 'months') return { age_months: patient.age_value };
  return { age_years: patient.age_value };
}
