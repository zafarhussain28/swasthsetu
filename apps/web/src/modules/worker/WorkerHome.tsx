import {
  Home,
  Inbox,
  ListChecks,
  OctagonAlert,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../core/auth/AuthContext';
import { SwUpdateBanner } from '../../core/pwa/SwUpdateBanner';
import { FormField, Header, SafetyBanner, StatusChip } from '../../core/ui';
import { ConsentStep } from './components/ConsentStep';
import { IntakeWizard } from './components/IntakeWizard';
import { PatientRegisterPanel } from './components/PatientRegisterPanel';
import { TriageResultScreen } from './components/TriageResultScreen';
import {
  getOutboxSummary,
  offlineDb,
  type OutboxSummary,
} from './offline/db';
import { seedOfflineBundleIfEmpty } from './offline/facilities';
import { createInitialIntakeDraft } from './offline/intakeHelpers';
import { recordPatientConsentOffline } from './offline/patients';
import type {
  ConsentChoice,
  IntakeDraftRecord,
  OfflinePatientRecord,
  OfflineTriageResultRecord,
} from './offline/types';

type WorkerTab = 'home' | 'patients' | 'tasks' | 'inbox' | 'me';
type VisitStage =
  | { kind: 'idle' }
  | { kind: 'pick_or_register' }
  | { kind: 'consent'; patient: OfflinePatientRecord }
  | { kind: 'consent_declined'; patient: OfflinePatientRecord }
  | { kind: 'wizard'; patient: OfflinePatientRecord; draft: IntakeDraftRecord }
  | { kind: 'result'; patient: OfflinePatientRecord; result: OfflineTriageResultRecord }
  | { kind: 'emergency_stub'; patient: OfflinePatientRecord | null };

export default function WorkerHome() {
  const { t } = useTranslation(['common', 'worker']);
  const { user, setupOfflinePin, logout } = useAuth();
  const [tab, setTab] = useState<WorkerTab>('home');
  const [visit, setVisit] = useState<VisitStage>({ kind: 'idle' });
  const [patients, setPatients] = useState<OfflinePatientRecord[]>([]);
  const [outboxSummary, setOutboxSummary] = useState<OutboxSummary>({
    pendingCount: 0,
    redPendingCount: 0,
    lastSyncAt: null,
  });
  const [pinInput, setPinInput] = useState('');
  const [pinStatus, setPinStatus] = useState<string | null>(null);

  const refreshLocalState = useCallback(async () => {
    await seedOfflineBundleIfEmpty(offlineDb);
    const [pts, summary] = await Promise.all([
      offlineDb.patients.orderBy('created_at').reverse().toArray(),
      getOutboxSummary(offlineDb),
    ]);
    setPatients(pts);
    setOutboxSummary(summary);
  }, []);

  // Recover any mid-intake draft seamlessly after reload (T-048).
  useEffect(() => {
    const hydrate = async () => {
      await refreshLocalState();
      const activeMeta = await offlineDb.meta.get('active_draft_id');
      if (typeof activeMeta?.value === 'string') {
        const draft = await offlineDb.intakes.get(activeMeta.value);
        if (draft && draft.intake_status === 'draft' && draft.client_patient_id) {
          const patient = await offlineDb.patients.get(draft.client_patient_id);
          if (patient) {
            setVisit({ kind: 'wizard', patient, draft });
          }
        }
      }
    };
    void hydrate();
  }, [refreshLocalState]);

  const startVisitForPatient = (patient: OfflinePatientRecord) => {
    if (patient.consent_choice === 'agree' || patient.consent_choice === 'decline_recording') {
      const draft = createInitialIntakeDraft(patient);
      setVisit({ kind: 'wizard', patient, draft });
    } else {
      setVisit({ kind: 'consent', patient });
    }
    void refreshLocalState();
  };

  const handleConsentSelect = async (choice: ConsentChoice, lang: 'en' | 'hi' | 'te') => {
    if (visit.kind !== 'consent') return;
    await recordPatientConsentOffline(offlineDb, visit.patient.client_patient_id, choice, lang);
    const updatedPatient: OfflinePatientRecord = {
      ...visit.patient,
      consent_choice: choice,
      consent_recorded_at: new Date().toISOString(),
    };
    await refreshLocalState();
    if (choice === 'decline_all') {
      setVisit({ kind: 'consent_declined', patient: updatedPatient });
      return;
    }
    const draft = createInitialIntakeDraft(updatedPatient);
    setVisit({ kind: 'wizard', patient: updatedPatient, draft });
  };

  const handleSetupPin = async (e: FormEvent) => {
    e.preventDefault();
    setPinStatus(null);
    try {
      await setupOfflinePin(pinInput);
      setPinInput('');
      setPinStatus(t('worker:offline_pin.saved'));
    } catch (err) {
      setPinStatus(err instanceof Error ? err.message : t('worker:offline_pin.invalid_format'));
    }
  };

  const intakeInProgress = visit.kind === 'wizard';

  return (
    <div className="min-h-screen bg-paper pb-24">
      <Header
        roleLabel={t('common:roles.worker')}
        pendingSyncCount={outboxSummary.pendingCount}
        showEmergencyButton
        onEmergencyClick={() =>
          setVisit({
            kind: 'emergency_stub',
            patient:
              visit.kind === 'result' || visit.kind === 'wizard' ? visit.patient : null,
          })
        }
      />

      <main className="mx-auto max-w-xl space-y-4 p-4">
        <SwUpdateBanner intakeInProgress={intakeInProgress} />
        {visit.kind !== 'result' ? <SafetyBanner /> : null}

        {visit.kind === 'pick_or_register' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h1 className="text-xl font-bold text-ink">{t('worker:home.new_visit')}</h1>
              <button
                type="button"
                onClick={() => setVisit({ kind: 'idle' })}
                className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
              >
                {t('common:actions.back')}
              </button>
            </div>

            {patients.length > 0 ? (
              <section className="space-y-2 rounded-panel border border-line bg-surface p-4">
                <h2 className="text-base font-bold text-ink">{t('worker:patients.existing_title')}</h2>
                <div className="space-y-2">
                  {patients.map((p) => (
                    <button
                      key={p.client_patient_id}
                      type="button"
                      onClick={() => startVisitForPatient(p)}
                      data-testid={`pick-patient-${p.client_patient_id}`}
                      className="flex min-h-[52px] w-full items-center justify-between rounded-input border border-line bg-paper px-3 py-2 text-left"
                    >
                      <span className="font-semibold text-ink">{p.name}</span>
                      <span className="text-xs text-ink-soft">
                        {p.age_value} {p.age_unit} · {p.village}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <PatientRegisterPanel
              existingPatients={patients}
              onSelectPatient={startVisitForPatient}
            />
          </div>
        ) : null}

        {visit.kind === 'consent' ? (
          <div className="space-y-3">
            <ConsentStep
              patientName={visit.patient.name}
              defaultLang={visit.patient.preferred_lang}
              value={visit.patient.consent_choice}
              onSelect={(choice, lang) => void handleConsentSelect(choice, lang)}
            />
            <button
              type="button"
              onClick={() => setVisit({ kind: 'pick_or_register' })}
              className="min-h-[48px] rounded-input border border-line bg-surface px-4 py-2 text-sm font-medium text-ink"
            >
              {t('common:actions.back')}
            </button>
          </div>
        ) : null}

        {visit.kind === 'consent_declined' ? (
          <div
            className="space-y-3 rounded-panel border border-line bg-surface p-5"
            data-testid="consent-declined-panel"
          >
            <h2 className="text-lg font-bold text-ink">{t('worker:consent.declined_title')}</h2>
            <p className="text-sm text-ink-soft">{t('worker:consent.declined_body')}</p>
            <button
              type="button"
              onClick={() => setVisit({ kind: 'idle' })}
              className="min-h-[48px] rounded-input bg-brand px-4 py-2 font-semibold text-brand-ink"
            >
              {t('worker:result.finish_btn')}
            </button>
          </div>
        ) : null}

        {visit.kind === 'wizard' ? (
          <IntakeWizard
            patient={visit.patient}
            initialDraft={visit.draft}
            onSubmitted={(result) => {
              void refreshLocalState();
              setVisit({ kind: 'result', patient: visit.patient, result });
            }}
            onCancel={() => {
              void offlineDb.meta.delete('active_draft_id');
              setVisit({ kind: 'idle' });
            }}
          />
        ) : null}

        {visit.kind === 'result' ? (
          <TriageResultScreen
            patient={visit.patient}
            record={visit.result}
            onOpenEmergency={() => setVisit({ kind: 'emergency_stub', patient: visit.patient })}
            onDone={() => {
              void refreshLocalState();
              setVisit({ kind: 'idle' });
            }}
          />
        ) : null}

        {visit.kind === 'emergency_stub' ? (
          <div
            className="space-y-3 rounded-panel border border-triage-red bg-triage-red-bg p-5 text-triage-red"
            data-testid="emergency-placeholder-card"
          >
            <div className="flex items-center gap-2 text-xl font-bold">
              <OctagonAlert className="h-6 w-6" aria-hidden="true" />
              <span>{t('worker:emergency.call_108_112')}</span>
            </div>
            <p className="text-sm font-medium">
              {visit.patient ? `${visit.patient.name} (${visit.patient.village}) — ` : ''}
              {t('worker:emergency.pending_t050_notice')}
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href="tel:108"
                className="inline-flex min-h-[48px] items-center rounded-input bg-triage-red px-4 py-2 font-bold text-white"
              >
                108
              </a>
              <a
                href="tel:112"
                className="inline-flex min-h-[48px] items-center rounded-input bg-triage-red px-4 py-2 font-bold text-white"
              >
                112
              </a>
              <button
                type="button"
                onClick={() => setVisit({ kind: 'idle' })}
                className="min-h-[48px] rounded-input border border-line bg-surface px-4 py-2 font-semibold text-ink"
              >
                {t('common:actions.back')}
              </button>
            </div>
          </div>
        ) : null}

        {visit.kind === 'idle' && tab === 'home' ? (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-ink">{t('worker:home.title')}</h1>

            <button
              type="button"
              onClick={() => setVisit({ kind: 'pick_or_register' })}
              data-testid="start-new-visit-btn"
              className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-panel bg-brand px-5 py-4 text-lg font-bold text-brand-ink"
            >
              <UserPlus className="h-6 w-6" aria-hidden="true" />
              <span>{t('worker:home.new_visit')}</span>
            </button>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-panel border border-line bg-surface p-4">
                <div className="text-sm text-ink-soft">{t('worker:home.patients_cached')}</div>
                <div className="mt-1 tabular-nums text-2xl font-bold text-ink">
                  {patients.length}
                </div>
              </div>
              <div className="rounded-panel border border-line bg-surface p-4">
                <div className="text-sm text-ink-soft">{t('worker:home.outbox_pending')}</div>
                <div className="mt-1 flex items-center gap-2 tabular-nums text-2xl font-bold text-ink">
                  <span>{outboxSummary.pendingCount}</span>
                  <StatusChip
                    status={outboxSummary.pendingCount > 0 ? 'pending' : 'synced'}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {visit.kind === 'idle' && tab === 'patients' ? (
          <section className="space-y-3 rounded-panel border border-line bg-surface p-4">
            <h2 className="text-lg font-bold text-ink">{t('common:nav.patients')}</h2>
            {patients.length === 0 ? (
              <p className="text-sm text-ink-soft">{t('worker:patients.empty')}</p>
            ) : (
              <div className="space-y-2">
                {patients.map((p) => (
                  <div
                    key={p.client_patient_id}
                    className="flex items-center justify-between rounded-input border border-line bg-paper p-3"
                  >
                    <div>
                      <div className="font-semibold text-ink">{p.name}</div>
                      <div className="text-xs text-ink-soft">
                        {p.age_value} {p.age_unit} · {p.village}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => startVisitForPatient(p)}
                      className="min-h-[44px] rounded-input bg-brand px-3 py-1.5 text-sm font-semibold text-brand-ink"
                    >
                      {t('worker:patients.start_visit')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {visit.kind === 'idle' && (tab === 'tasks' || tab === 'inbox') ? (
          <section className="space-y-2 rounded-panel border border-line bg-surface p-4">
            <h2 className="text-lg font-bold text-ink">{t(`common:nav.${tab}`)}</h2>
            <p className="text-sm text-ink-soft">{t('common:states.empty_hint')}</p>
          </section>
        ) : null}

        {visit.kind === 'idle' && tab === 'me' ? (
          <section className="space-y-4 rounded-panel border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-ink">{user?.name}</h2>
                <p className="text-sm text-ink-soft">{t('common:roles.worker')}</p>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="min-h-[48px] rounded-input border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink"
              >
                {t('common:actions.logout')}
              </button>
            </div>

            <form onSubmit={(e) => void handleSetupPin(e)} className="space-y-3 border-t border-line pt-4">
              <FormField
                id="setup-offline-pin"
                label={t('worker:offline_pin.setup_label')}
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                required
              />
              <button
                type="submit"
                className="min-h-[48px] rounded-input bg-brand px-4 py-2 font-semibold text-brand-ink"
              >
                {t('worker:offline_pin.save_btn')}
              </button>
              {pinStatus ? (
                <p className="text-sm font-medium text-ink" role="status">
                  {pinStatus}
                </p>
              ) : null}
            </form>
          </section>
        ) : null}
      </main>

      <nav
        aria-label={t('worker:nav.aria_label')}
        className="fixed inset-x-0 bottom-0 border-t border-line bg-surface"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {(
            [
              { id: 'home', icon: Home },
              { id: 'patients', icon: Users },
              { id: 'tasks', icon: ListChecks },
              { id: 'inbox', icon: Inbox },
              { id: 'me', icon: User },
            ] as const
          ).map(({ id, icon: Icon }) => {
            const active = visit.kind === 'idle' && tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (!intakeInProgress) {
                    setVisit({ kind: 'idle' });
                  }
                  setTab(id);
                }}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-xs font-semibold ${active ? 'text-brand' : 'text-ink-soft'
                  }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{t(`common:nav.${id}`)}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
