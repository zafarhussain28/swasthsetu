import { UserCheck, UserPlus, AlertCircle } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Sex, SupportedLang } from '@swasthsetu/shared';
import { FormField } from '../../../core/ui';
import { offlineDb } from '../offline/db';
import { STATIC_FACILITY_SEED, seedOfflineBundleIfEmpty } from '../offline/facilities';
import {
  findPatientDuplicates,
  registerPatientOffline,
  type PatientRegistrationInput,
} from '../offline/patients';
import type { OfflinePatientRecord, PhoneOwner } from '../offline/types';

export function PatientRegisterPanel({
  existingPatients,
  onSelectPatient,
}: {
  existingPatients: readonly OfflinePatientRecord[];
  onSelectPatient: (patient: OfflinePatientRecord) => void;
}) {
  const { t } = useTranslation(['worker', 'common']);
  const [name, setName] = useState('');
  const [sex, setSex] = useState<Sex>('F');
  const [ageValue, setAgeValue] = useState('');
  const [ageUnit, setAgeUnit] = useState<'years' | 'months' | 'days'>('years');
  const [villageQuery, setVillageQuery] = useState('');
  const [village, setVillage] = useState(STATIC_FACILITY_SEED.villages[0]?.name ?? 'Kothapally');
  const [phone, setPhone] = useState('');
  const [phoneOwner, setPhoneOwner] = useState<PhoneOwner>('self');
  const [sharedPhone, setSharedPhone] = useState(false);
  const [preferredLang, setPreferredLang] = useState<SupportedLang>('hi');
  const [allergies, setAllergies] = useState('');
  const [isPregnant, setIsPregnant] = useState(false);
  const [postpartumWeeks, setPostpartumWeeks] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void seedOfflineBundleIfEmpty(offlineDb);
  }, []);

  const filteredVillages = useMemo(() => {
    const q = villageQuery.trim().toLowerCase();
    const list = STATIC_FACILITY_SEED.villages;
    if (!q) return list;
    return list.filter(
      (v) => v.name.toLowerCase().includes(q) || v.block.toLowerCase().includes(q),
    );
  }, [villageQuery]);

  const duplicates = useMemo(
    () => findPatientDuplicates(existingPatients, { name, village, phone }),
    [existingPatients, name, village, phone],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedAge = Number.parseInt(ageValue, 10);
    if (!name.trim() || Number.isNaN(parsedAge) || parsedAge < 0) {
      setError(t('worker:register.validation_error'));
      return;
    }

    const parsedPostpartum =
      postpartumWeeks.trim() === '' ? null : Number.parseInt(postpartumWeeks, 10);

    const payload: PatientRegistrationInput = {
      name,
      sex,
      age_value: parsedAge,
      age_unit: ageUnit,
      village,
      phone,
      phone_owner: phoneOwner,
      shared_phone: sharedPhone || phoneOwner !== 'self',
      preferred_lang: preferredLang,
      allergies,
      is_pregnant: sex === 'F' && isPregnant,
      postpartum_weeks:
        sex === 'F' && parsedPostpartum !== null && !Number.isNaN(parsedPostpartum)
          ? parsedPostpartum
          : null,
    };

    setSaving(true);
    try {
      const created = await registerPatientOffline(offlineDb, payload);
      onSelectPatient(created);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 rounded-panel border border-line bg-surface p-5"
      data-testid="patient-register-form"
    >
      <div className="flex items-center gap-2">
        <UserPlus className="h-5 w-5 text-brand" aria-hidden="true" />
        <h2 className="text-lg font-bold text-ink">{t('worker:register.title')}</h2>
      </div>

      <FormField
        id="reg-name"
        label={t('worker:register.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />

      {duplicates.length > 0 ? (
        <div
          role="region"
          aria-label={t('worker:register.duplicates_title')}
          data-testid="patient-dedupe-banner"
          className="space-y-2 rounded-panel border border-triage-yellow bg-triage-yellow-bg p-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-triage-yellow">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('worker:register.duplicates_title')}</span>
          </div>
          <div className="space-y-2">
            {duplicates.map((dup) => (
              <div
                key={dup.client_patient_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-line bg-surface p-2.5 text-sm"
              >
                <div>
                  <div className="font-semibold text-ink">{dup.name}</div>
                  <div className="text-xs text-ink-soft">
                    {dup.village} · {dup.age_value} {dup.age_unit} · {dup.phone || '—'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectPatient(dup)}
                  data-testid={`use-existing-${dup.client_patient_id}`}
                  className="inline-flex min-h-[48px] items-center gap-1.5 rounded-input bg-brand px-3 py-2 text-sm font-semibold text-brand-ink"
                >
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{t('worker:register.use_existing')}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-sex" className="text-base font-medium text-ink">
            {t('worker:register.sex')}
          </label>
          <select
            id="reg-sex"
            value={sex}
            onChange={(e) => setSex(e.target.value as Sex)}
            className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-base text-ink"
          >
            <option value="F">{t('worker:register.sex_f')}</option>
            <option value="M">{t('worker:register.sex_m')}</option>
            <option value="O">{t('worker:register.sex_o')}</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-lang" className="text-base font-medium text-ink">
            {t('worker:register.preferred_lang')}
          </label>
          <select
            id="reg-lang"
            value={preferredLang}
            onChange={(e) => setPreferredLang(e.target.value as SupportedLang)}
            className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-base text-ink"
          >
            <option value="hi">{t('worker:register.lang_hi')}</option>
            <option value="te">{t('worker:register.lang_te')}</option>
            <option value="en">{t('worker:register.lang_en')}</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FormField
          id="reg-age"
          label={t('worker:register.age')}
          type="number"
          inputMode="numeric"
          min={0}
          max={120}
          value={ageValue}
          onChange={(e) => setAgeValue(e.target.value)}
          required
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-age-unit" className="text-base font-medium text-ink">
            {t('worker:register.age_unit')}
          </label>
          <select
            id="reg-age-unit"
            value={ageUnit}
            onChange={(e) => setAgeUnit(e.target.value as 'years' | 'months' | 'days')}
            className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-base text-ink"
          >
            <option value="years">{t('worker:register.unit_years')}</option>
            <option value="months">{t('worker:register.unit_months')}</option>
            <option value="days">{t('worker:register.unit_days')}</option>
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <FormField
          id="reg-village-search"
          label={t('worker:register.village_search')}
          value={villageQuery}
          onChange={(e) => setVillageQuery(e.target.value)}
          placeholder={t('worker:register.village_search_placeholder')}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-village" className="text-base font-medium text-ink">
            {t('worker:register.village')}
          </label>
          <select
            id="reg-village"
            value={village}
            onChange={(e) => setVillage(e.target.value)}
            className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-base text-ink"
          >
            {filteredVillages.map((v) => (
              <option key={v.id} value={v.name}>
                {v.name} ({v.block})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          id="reg-phone"
          label={t('worker:register.phone')}
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reg-phone-owner" className="text-base font-medium text-ink">
            {t('worker:register.phone_owner')}
          </label>
          <select
            id="reg-phone-owner"
            value={phoneOwner}
            onChange={(e) => setPhoneOwner(e.target.value as PhoneOwner)}
            className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-base text-ink"
          >
            <option value="self">{t('worker:register.owner_self')}</option>
            <option value="family">{t('worker:register.owner_family')}</option>
            <option value="asha">{t('worker:register.owner_asha')}</option>
          </select>
        </div>
      </div>

      <label className="flex min-h-[48px] items-center gap-3 rounded-input border border-line bg-paper px-3 py-2 text-base text-ink">
        <input
          type="checkbox"
          checked={sharedPhone}
          onChange={(e) => setSharedPhone(e.target.checked)}
          className="h-5 w-5 accent-brand"
        />
        <span>{t('worker:register.shared_phone')}</span>
      </label>

      {sex === 'F' ? (
        <div className="space-y-3 rounded-panel border border-line bg-paper p-3">
          <label className="flex min-h-[48px] items-center gap-3 text-base font-medium text-ink">
            <input
              type="checkbox"
              checked={isPregnant}
              onChange={(e) => setIsPregnant(e.target.checked)}
              data-testid="reg-is-pregnant"
              className="h-5 w-5 accent-brand"
            />
            <span>{t('worker:register.is_pregnant')}</span>
          </label>
          <FormField
            id="reg-postpartum"
            label={t('worker:register.postpartum_weeks')}
            type="number"
            inputMode="numeric"
            min={0}
            max={52}
            value={postpartumWeeks}
            onChange={(e) => setPostpartumWeeks(e.target.value)}
          />
        </div>
      ) : null}

      <FormField
        id="reg-allergies"
        label={t('worker:register.allergies')}
        value={allergies}
        onChange={(e) => setAllergies(e.target.value)}
      />

      {error ? (
        <p role="alert" className="text-sm font-semibold text-triage-red">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={saving}
        data-testid="reg-submit-btn"
        className="min-h-[48px] w-full rounded-input bg-brand px-4 py-3 text-base font-bold text-brand-ink disabled:opacity-50"
      >
        {t('worker:register.submit')}
      </button>
    </form>
  );
}
