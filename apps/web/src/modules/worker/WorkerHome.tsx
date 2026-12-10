import {
  Building2,
  CheckCircle2,
  Home,
  Inbox,
  ListChecks,
  RefreshCw,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { apiRequest } from '../../core/api/client';
import { useAuth } from '../../core/auth/AuthContext';
import { SwUpdateBanner } from '../../core/pwa/SwUpdateBanner';
import { FormField, Header, SafetyBanner, StatusChip } from '../../core/ui';
import { ConsentStep } from './components/ConsentStep';
import { EmergencyScreen } from './components/EmergencyScreen';
import { FacilityFinderPanel } from './components/FacilityFinderPanel';
import { IntakeWizard } from './components/IntakeWizard';
import { PatientRegisterPanel } from './components/PatientRegisterPanel';
import { SyncCenterPanel } from './components/SyncCenterPanel';
import { TriageResultScreen } from './components/TriageResultScreen';
import {
  UnsyncedDataError,
  createClientUuid,
  enqueueOutboxEvent,
  getOutboxSummary,
  offlineDb,
  wipeLocalPatientData,
  type OutboxSummary,
} from './offline/db';
import { linkPatientToManualEmergency } from './offline/emergencyHelpers';
import { seedOfflineBundleIfEmpty } from './offline/facilities';
import { createInitialIntakeDraft } from './offline/intakeHelpers';
import { recordPatientConsentOffline } from './offline/patients';
import { pushPendingOutboxOnce } from './offline/syncClient';
import type {
  ConsentChoice,
  IntakeDraftRecord,
  OfflineMessageRecord,
  OfflinePatientRecord,
  OfflineTaskRecord,
  OfflineTriageResultRecord,
  VitalsDraftState,
} from './offline/types';

type WorkerTab = 'home' | 'patients' | 'tasks' | 'inbox' | 'me';
type WorkerSubView = 'tab' | 'facilities' | 'sync';

const ServerInboxItemSchema = z.object({
  id: z.string(),
  episode_id: z.string(),
  patient_name: z.string(),
  short_code: z.string(),
  rendered_en: z.string(),
  rendered_hi: z.string(),
  rendered_te: z.string(),
  rx_body_text: z.string().nullable().optional(),
  rx_sha256: z.string().nullable().optional(),
  read_at: z.string().nullable(),
  created_at: z.string(),
});
const ServerInboxSchema = z.object({ items: z.array(ServerInboxItemSchema) });
const ServerAckSchema = z.object({ id: z.string(), read_at: z.string() });
const ServerPatientsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      sex: z.enum(['F', 'M', 'O']),
      age_years: z.number().nullable().optional(),
      preferred_lang: z.enum(['en', 'hi', 'te']).optional(),
      shared_phone: z.boolean().optional(),
    }),
  ),
});
const ServerWorkerTaskSchema = z.object({
  id: z.string(),
  episode_id: z.string(),
  patient_name: z.string(),
  type: z.string(),
  status: z.string(),
  owner_role: z.string(),
  due_at: z.string().nullable(),
});
const ServerWorkerEpisodeSchema = z.object({
  episode_id: z.string(),
  patient_name: z.string(),
  status: z.string(),
});
const ServerWorkerTasksSchema = z.object({
  tasks: z.array(ServerWorkerTaskSchema),
  episodes: z.array(ServerWorkerEpisodeSchema),
});
const SimulateFollowupSchema = z.object({
  task: z.object({
    id: z.string(),
    episode_id: z.string(),
    patient_name: z.string(),
    type: z.string(),
    status: z.string(),
  }),
});
const CompleteServerTaskSchema = z.object({
  id: z.string(),
  status: z.string(),
  verify_status: z.string(),
});
type ServerInboxItem = z.infer<typeof ServerInboxItemSchema>;
type ServerWorkerTask = z.infer<typeof ServerWorkerTaskSchema>;
type ServerWorkerEpisode = z.infer<typeof ServerWorkerEpisodeSchema>;
type VisitStage =
  | { kind: 'idle' }
  | { kind: 'pick_or_register' }
  | { kind: 'consent'; patient: OfflinePatientRecord }
  | { kind: 'consent_declined'; patient: OfflinePatientRecord }
  | { kind: 'wizard'; patient: OfflinePatientRecord; draft: IntakeDraftRecord }
  | {
    kind: 'result';
    patient: OfflinePatientRecord;
    result: OfflineTriageResultRecord;
    vitalsSnapshot: VitalsDraftState | null;
  }
  | {
    kind: 'emergency';
    episodeId: string;
    patient: OfflinePatientRecord | null;
    result: OfflineTriageResultRecord | null;
    vitalsSnapshot: VitalsDraftState | null;
    villageName: string | null;
    isManual: boolean;
  };

export default function WorkerHome() {
  const { t } = useTranslation(['common', 'worker']);
  const { user, offlineUnlocked, setupOfflinePin, logout } = useAuth();
  const [tab, setTab] = useState<WorkerTab>('home');
  const [subView, setSubView] = useState<WorkerSubView>('tab');
  const [visit, setVisit] = useState<VisitStage>({ kind: 'idle' });
  const [patients, setPatients] = useState<OfflinePatientRecord[]>([]);
  const [tasks, setTasks] = useState<OfflineTaskRecord[]>([]);
  const [messages, setMessages] = useState<OfflineMessageRecord[]>([]);
  const [serverInbox, setServerInbox] = useState<ServerInboxItem[]>([]);
  const [serverTasks, setServerTasks] = useState<ServerWorkerTask[]>([]);
  const [serverEpisodes, setServerEpisodes] = useState<ServerWorkerEpisode[]>([]);
  const [simFollowupNotice, setSimFollowupNotice] = useState<string | null>(null);
  const [outboxSummary, setOutboxSummary] = useState<OutboxSummary>({
    pendingCount: 0,
    redPendingCount: 0,
    lastSyncAt: null,
  });
  const [pinInput, setPinInput] = useState('');
  const [pinStatus, setPinStatus] = useState<string | null>(null);
  const [wipeConfirmPending, setWipeConfirmPending] = useState(false);

  const refreshLocalState = useCallback(async () => {
    await seedOfflineBundleIfEmpty(offlineDb);
    const [pts, tsks, msgs, summary] = await Promise.all([
      offlineDb.patients.orderBy('created_at').reverse().toArray(),
      offlineDb.tasks.toArray(),
      offlineDb.messages.toArray(),
      getOutboxSummary(offlineDb),
    ]);
    const rankWeight = { RED: 0, YELLOW: 1, GREEN: 2 };
    tsks.sort((a, b) => rankWeight[a.priority] - rankWeight[b.priority]);
    setPatients(pts);
    setTasks(tsks);
    setMessages(msgs);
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

  // S1/S4: When online and logged in against the real API, push pending outbox & load inbox/patients.
  const loadOnlineWorkerData = useCallback(async () => {
    if (!user || offlineUnlocked) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const ptsRes = await apiRequest('/api/v1/patients', ServerPatientsSchema);
      const now = new Date().toISOString();
      let added = false;
      for (const sp of ptsRes.items) {
        const exists = await offlineDb.patients.get(sp.id);
        if (!exists) {
          await offlineDb.patients.put({
            client_patient_id: sp.id,
            server_id: sp.id,
            name: sp.name,
            sex: sp.sex,
            age_value: sp.age_years ?? 30,
            age_unit: 'years',
            village: 'Veliminedu',
            phone: '',
            phone_owner: 'self',
            shared_phone: sp.shared_phone ?? false,
            preferred_lang: sp.preferred_lang ?? 'en',
            allergies: '',
            is_pregnant: false,
            postpartum_weeks: null,
            consent_choice: 'agree',
            consent_recorded_at: now,
            created_at: now,
            updated_at: now,
          });
          added = true;
        }
      }
      if (added) await refreshLocalState();
    } catch {
      // Offline or unauthenticated
    }
    try {
      const inboxRes = await apiRequest('/api/v1/worker/inbox', ServerInboxSchema);
      setServerInbox(inboxRes.items);
    } catch {
      // Offline or unauthenticated
    }
    try {
      const wtRes = await apiRequest('/api/v1/worker/tasks', ServerWorkerTasksSchema);
      setServerTasks(wtRes.tasks);
      setServerEpisodes(wtRes.episodes);
    } catch {
      // Offline or unauthenticated
    }
  }, [user, offlineUnlocked, refreshLocalState]);

  const handleSimulateMissedFollowup = async (episodeId: string) => {
    const res = await apiRequest(
      `/api/v1/episodes/${episodeId}/simulate-missed-followup`,
      SimulateFollowupSchema,
      { method: 'POST' },
    );
    setSimFollowupNotice(
      t('worker:tasks.missed_followup_created', { name: res.task.patient_name }),
    );
    const wtRes = await apiRequest('/api/v1/worker/tasks', ServerWorkerTasksSchema);
    setServerTasks(wtRes.tasks);
    setServerEpisodes(wtRes.episodes);
  };

  const handleCompleteServerTask = async (taskId: string) => {
    await apiRequest(`/api/v1/tasks/${taskId}/complete`, CompleteServerTaskSchema, {
      method: 'POST',
    });
    const wtRes = await apiRequest('/api/v1/worker/tasks', ServerWorkerTasksSchema);
    setServerTasks(wtRes.tasks);
    setServerEpisodes(wtRes.episodes);
  };

  useEffect(() => {
    if (!user) return;
    const tryPush = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const outcome = await pushPendingOutboxOnce(offlineDb);
      if (outcome.synced > 0) {
        await refreshLocalState();
      }
      if (!offlineUnlocked) {
        await loadOnlineWorkerData();
      }
    };
    void tryPush();
    const onOnline = () => void tryPush();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [user, offlineUnlocked, refreshLocalState, loadOnlineWorkerData]);

  const handleAckInboxMessage = async (msgId: string) => {
    const res = await apiRequest(`/api/v1/messages/${msgId}/ack`, ServerAckSchema, {
      method: 'POST',
    });
    setServerInbox((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, read_at: res.read_at } : m)),
    );
  };

  const openManualOrActiveEmergency = () => {
    // B1 + B2: Open EmergencyScreen immediately in-memory from ANY screen, even with no patient!
    if (visit.kind === 'result') {
      setVisit({
        kind: 'emergency',
        episodeId: visit.result.client_episode_id,
        patient: visit.patient,
        result: visit.result,
        vitalsSnapshot: visit.vitalsSnapshot,
        villageName: visit.patient.village,
        isManual: false,
      });
      return;
    }
    if (visit.kind === 'wizard') {
      setVisit({
        kind: 'emergency',
        episodeId: visit.draft.client_episode_id,
        patient: visit.patient,
        result: null,
        vitalsSnapshot: visit.draft.vitals,
        villageName: visit.patient.village,
        isManual: true,
      });
      return;
    }
    if (visit.kind === 'emergency') return;

    setVisit({
      kind: 'emergency',
      episodeId: createClientUuid(),
      patient: null,
      result: null,
      vitalsSnapshot: null,
      villageName: null,
      isManual: true,
    });
  };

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

  const handleCompleteTask = async (task: OfflineTaskRecord) => {
    const now = new Date().toISOString();
    await offlineDb.transaction('rw', [offlineDb.tasks, offlineDb.outbox], async () => {
      await offlineDb.tasks.update(task.id, { status: 'done' });
      await enqueueOutboxEvent(offlineDb, {
        client_event_id: `task-done-${task.id}`,
        type: 'task_completed',
        entity_id: task.client_episode_id,
        priority: task.priority === 'RED' ? 0 : task.priority === 'YELLOW' ? 1 : 2,
        device_time: now,
        payload: { task_id: task.id, client_episode_id: task.client_episode_id },
      });
    });
    await refreshLocalState();
  };

  const handleWipeAndLogout = async (confirmed: boolean) => {
    try {
      await wipeLocalPatientData(offlineDb, { confirmed });
      setWipeConfirmPending(false);
      await logout();
    } catch (err) {
      if (err instanceof UnsyncedDataError) {
        setWipeConfirmPending(true);
      }
    }
  };

  const intakeInProgress = visit.kind === 'wizard';
  const pendingTasksCount = tasks.filter((item) => item.status === 'pending').length;

  return (
    <div className="min-h-screen bg-paper pb-24">
      <Header
        roleLabel={t('common:roles.worker')}
        pendingSyncCount={outboxSummary.pendingCount}
        showEmergencyButton
        onEmergencyClick={openManualOrActiveEmergency}
      />

      <main className="mx-auto max-w-xl space-y-4 p-4">
        <SwUpdateBanner intakeInProgress={intakeInProgress} />
        {visit.kind !== 'result' && visit.kind !== 'emergency' ? <SafetyBanner /> : null}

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
              const vitalsSnapshot = visit.draft.vitals;
              void refreshLocalState();
              setVisit({ kind: 'result', patient: visit.patient, result, vitalsSnapshot });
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
            onOpenEmergency={() =>
              setVisit({
                kind: 'emergency',
                episodeId: visit.result.client_episode_id,
                patient: visit.patient,
                result: visit.result,
                vitalsSnapshot: visit.vitalsSnapshot,
                villageName: visit.patient.village,
                isManual: false,
              })
            }
            onDone={() => {
              void refreshLocalState();
              setVisit({ kind: 'idle' });
            }}
          />
        ) : null}

        {visit.kind === 'emergency' ? (
          <EmergencyScreen
            episodeId={visit.episodeId}
            patient={visit.patient}
            triageResult={visit.result?.result ?? null}
            vitalsSnapshot={visit.vitalsSnapshot}
            villageName={visit.villageName}
            isManual={visit.isManual}
            availablePatients={patients}
            onLinkPatient={(linked) => {
              void linkPatientToManualEmergency(visit.episodeId, linked).then(refreshLocalState);
              setVisit({
                ...visit,
                patient: linked,
                villageName: linked.village,
              });
            }}
            onExit={() => {
              void refreshLocalState();
              setVisit({ kind: 'idle' });
            }}
          />
        ) : null}

        {visit.kind === 'idle' && subView === 'facilities' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSubView('tab')}
              className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
            >
              {t('common:actions.back')}
            </button>
            <FacilityFinderPanel />
          </div>
        ) : null}

        {visit.kind === 'idle' && subView === 'sync' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSubView('tab')}
              className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink"
            >
              {t('common:actions.back')}
            </button>
            <SyncCenterPanel onChanged={refreshLocalState} />
          </div>
        ) : null}

        {visit.kind === 'idle' && subView === 'tab' && tab === 'home' ? (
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
              <button
                type="button"
                onClick={() => setTab('tasks')}
                className="rounded-panel border border-line bg-surface p-4 text-left"
              >
                <div className="text-sm text-ink-soft">{t('worker:home.tasks_today')}</div>
                <div className="mt-1 tabular-nums text-2xl font-bold text-ink">
                  {pendingTasksCount}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSubView('sync')}
                data-testid="open-sync-center-btn"
                className="rounded-panel border border-line bg-surface p-4 text-left"
              >
                <div className="text-sm text-ink-soft">{t('worker:home.outbox_pending')}</div>
                <div className="mt-1 flex items-center gap-2 tabular-nums text-2xl font-bold text-ink">
                  <span>{outboxSummary.pendingCount}</span>
                  {outboxSummary.pendingCount > 0 ? (
                    <StatusChip status="pending" />
                  ) : outboxSummary.lastSyncAt ? (
                    <StatusChip status="synced" />
                  ) : null}
                </div>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setSubView('facilities')}
                data-testid="open-facility-finder-btn"
                className="flex min-h-[52px] items-center justify-center gap-2 rounded-panel border border-line bg-surface px-4 py-3 text-sm font-semibold text-brand"
              >
                <Building2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('worker:facilities.title')}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubView('sync')}
                className="flex min-h-[52px] items-center justify-center gap-2 rounded-panel border border-line bg-surface px-4 py-3 text-sm font-semibold text-brand"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>{t('worker:sync.title')}</span>
              </button>
            </div>
          </div>
        ) : null}

        {visit.kind === 'idle' && subView === 'tab' && tab === 'patients' ? (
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

        {visit.kind === 'idle' && subView === 'tab' && tab === 'tasks' ? (
          <section className="space-y-3 rounded-panel border border-line bg-surface p-4" data-testid="worker-tasks-tab">
            <h2 className="text-lg font-bold text-ink">{t('common:nav.tasks')}</h2>
            {simFollowupNotice ? (
              <p role="status" className="text-sm font-semibold text-triage-green">
                {simFollowupNotice}
              </p>
            ) : null}
            {serverEpisodes.length > 0 ? (
              <div className="space-y-2 rounded-input border border-line bg-paper p-3">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-soft">
                  {t('worker:tasks.server_episodes_title')}
                </div>
                {serverEpisodes.map((ep) => (
                  <div
                    key={ep.episode_id}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span className="font-semibold text-ink">
                      {ep.patient_name} · {ep.status}
                    </span>
                    {import.meta.env.VITE_DEMO_MODE === 'true' ? (
                      <button
                        type="button"
                        data-testid="simulate-missed-followup-btn"
                        onClick={() => void handleSimulateMissedFollowup(ep.episode_id)}
                        className="min-h-[40px] rounded-input border border-triage-yellow bg-triage-yellow-bg px-3 py-1.5 text-xs font-bold text-triage-yellow"
                      >
                        {t('worker:tasks.simulate_missed_followup')}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {serverTasks.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wide text-ink-soft">
                  {t('worker:tasks.server_tasks_title')}
                </div>
                <ul className="space-y-2">
                  {serverTasks.map((tk) => (
                    <li
                      key={tk.id}
                      data-testid={`server-worker-task-${tk.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-line bg-paper p-3 text-sm"
                    >
                      <div>
                        <div className="font-semibold text-ink">
                          {tk.patient_name} · {tk.type}
                        </div>
                        <div className="text-xs text-ink-soft">
                          {tk.owner_role} · {tk.status}
                        </div>
                      </div>
                      {tk.status !== 'done' ? (
                        <button
                          type="button"
                          onClick={() => void handleCompleteServerTask(tk.id)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-input bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>{t('worker:tasks.mark_done')}</span>
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {tasks.length === 0 && serverTasks.length === 0 ? (
              <p className="text-sm text-ink-soft">{t('common:states.empty_hint')}</p>
            ) : tasks.length > 0 ? (
              <ul className="space-y-2">
                {tasks.map((task) => (
                  <li
                    key={task.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-line bg-paper p-3 text-sm"
                  >
                    <div>
                      <div className="font-semibold text-ink">{task.title}</div>
                      <div className="text-xs text-ink-soft">
                        {task.priority} · {task.status}
                      </div>
                    </div>
                    {task.status === 'pending' ? (
                      <button
                        type="button"
                        onClick={() => void handleCompleteTask(task)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-input bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{t('worker:tasks.mark_done')}</span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {visit.kind === 'idle' && subView === 'tab' && tab === 'inbox' ? (
          <section className="space-y-3 rounded-panel border border-line bg-surface p-4" data-testid="worker-inbox-tab">
            <h2 className="text-lg font-bold text-ink">{t('common:nav.inbox')}</h2>
            {serverInbox.length === 0 && messages.length === 0 ? (
              <p className="text-sm text-ink-soft">{t('common:states.empty_hint')}</p>
            ) : (
              <ul className="space-y-3">
                {serverInbox.map((m) => (
                  <li
                    key={m.id}
                    data-testid={`inbox-msg-${m.id}`}
                    className="space-y-2 rounded-input border border-line bg-paper p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-ink">
                        {m.patient_name} ({m.short_code})
                      </span>
                      {m.read_at ? (
                        <span
                          data-testid={`told-confirmed-${m.id}`}
                          className="rounded-chip bg-triage-green-bg px-2.5 py-0.5 text-xs font-bold text-triage-green"
                        >
                          {t('worker:tasks.confirmed_told')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleAckInboxMessage(m.id)}
                          data-testid={`mark-told-patient-btn-${m.id}`}
                          className="min-h-[44px] rounded-input bg-brand px-3 py-1.5 text-xs font-bold text-brand-ink"
                        >
                          {t('worker:tasks.told_patient')}
                        </button>
                      )}
                    </div>
                    <pre className="whitespace-pre-wrap text-xs text-ink">{m.rendered_en}</pre>
                    <pre className="whitespace-pre-wrap text-xs text-ink-soft">{m.rendered_hi}</pre>
                    <pre className="whitespace-pre-wrap text-xs text-ink-soft">{m.rendered_te}</pre>
                  </li>
                ))}
                {messages.map((m) => (
                  <li key={m.id} className="rounded-input border border-line bg-paper p-3 text-sm">
                    <p>{m.body_en}</p>
                    <p className="mt-1">{m.body_hi}</p>
                    <p className="mt-1">{m.body_te}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {visit.kind === 'idle' && subView === 'tab' && tab === 'me' ? (
          <section className="space-y-4 rounded-panel border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-ink">{user?.name}</h2>
                <p className="text-sm text-ink-soft">{t('common:roles.worker')}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleWipeAndLogout(false)}
                className="min-h-[48px] rounded-input border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink"
              >
                {t('common:actions.logout')}
              </button>
            </div>

            {wipeConfirmPending ? (
              <div className="space-y-2 rounded-panel border border-triage-red bg-triage-red-bg p-3 text-sm">
                <p className="font-semibold text-triage-red">{t('worker:sync.wipe_confirm_msg')}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleWipeAndLogout(true)}
                    className="min-h-[44px] rounded-input bg-triage-red px-3 py-1.5 font-bold text-white"
                  >
                    {t('worker:sync.wipe_confirm_btn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWipeConfirmPending(false)}
                    className="min-h-[44px] rounded-input border border-line bg-surface px-3 py-1.5 text-ink"
                  >
                    {t('common:actions.cancel')}
                  </button>
                </div>
              </div>
            ) : null}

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
            const active = visit.kind === 'idle' && subView === 'tab' && tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (!intakeInProgress) {
                    setVisit({ kind: 'idle' });
                  }
                  setSubView('tab');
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
