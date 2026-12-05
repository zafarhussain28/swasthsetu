import Dexie from 'dexie';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../src/App';
import i18n from '../src/core/i18n';
import LoginPage from '../src/modules/auth/LoginPage';
import { AuthProvider } from '../src/core/auth/AuthContext';
import { DangerSignsStep } from '../src/modules/worker/components/DangerSignsStep';
import { SyncCenterPanel } from '../src/modules/worker/components/SyncCenterPanel';
import {
  SwasthSetuOfflineDB,
  UnsyncedDataError,
  enqueueOutboxEvent,
  getOrderedPendingOutbox,
  offlineDb,
  wipeLocalPatientData,
} from '../src/modules/worker/offline/db';
import { haversineKm, seedOfflineBundleIfEmpty } from '../src/modules/worker/offline/facilities';
import { saveOfflineWorkerSession, verifyOfflinePin } from '../src/modules/worker/offline/offlineAuth';
import { findPatientDuplicates, registerPatientOffline } from '../src/modules/worker/offline/patients';

describe('M3 Worker Offline Core (T-040 to T-049)', () => {
  beforeEach(async () => {
    await wipeLocalPatientData(offlineDb, { confirmed: true });
    await offlineDb.facilities.clear();
    await offlineDb.villages.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('T-041 upgrades Dexie schema from v1 fixture to v2 cleanly and preserves outbox priority order', async () => {
    const dbName = `test_upgrade_${Date.now()}`;
    const legacy = new Dexie(dbName);
    legacy.version(1).stores({
      session: 'id, user_id, role',
      patients: 'client_patient_id, server_id, name, village, phone',
      episodes: 'client_episode_id, client_patient_id, status, current_level, updated_at',
      intakes: 'id, client_episode_id, client_patient_id, updated_at',
      vitals: 'id, client_episode_id, recorded_at',
      audio_clips: 'client_clip_id, client_episode_id, sync_status',
      triage_results: 'id, client_episode_id, level, evaluated_at',
      tasks: 'id, client_episode_id, status, due_at',
      messages: 'id, client_episode_id, received_at',
      facilities: 'id, type, block, available, emergency_capable',
      outbox: 'client_event_id, type, entity_id, priority, device_time, status',
      meta: 'key',
    });
    await legacy.open();
    await legacy.table('intakes').put({
      id: 'draft-v1',
      client_episode_id: 'ep-v1',
      client_patient_id: 'pt-v1',
      updated_at: '2026-11-28T10:00:00Z',
    });
    legacy.close();

    const upgraded = new SwasthSetuOfflineDB(dbName);
    await upgraded.open();
    const migratedDraft = await upgraded.intakes.get('draft-v1');
    expect(migratedDraft?.intake_status).toBe('draft');

    await enqueueOutboxEvent(upgraded, {
      type: 'intake_submitted',
      entity_id: 'ep-green',
      priority: 2,
      device_time: '2026-11-29T08:00:00Z',
      payload: {},
    });
    await enqueueOutboxEvent(upgraded, {
      type: 'intake_submitted',
      entity_id: 'ep-red-later',
      priority: 0,
      device_time: '2026-11-29T09:00:00Z',
      payload: {},
    });
    await enqueueOutboxEvent(upgraded, {
      type: 'intake_submitted',
      entity_id: 'ep-red-older',
      priority: 0,
      device_time: '2026-11-29T07:00:00Z',
      payload: {},
    });

    const ordered = await getOrderedPendingOutbox(upgraded);
    expect(ordered.map((e) => e.entity_id)).toEqual(['ep-red-older', 'ep-red-later', 'ep-green']);

    await expect(wipeLocalPatientData(upgraded, { confirmed: false })).rejects.toBeInstanceOf(
      UnsyncedDataError,
    );
    await wipeLocalPatientData(upgraded, { confirmed: true });
    expect(await upgraded.outbox.count()).toBe(0);

    upgraded.close();
    await Dexie.delete(dbName);
  });

  it('T-040 seeds 25 synthetic facilities and computes accurate Haversine distances', async () => {
    await seedOfflineBundleIfEmpty(offlineDb);
    expect(await offlineDb.facilities.count()).toBe(25);
    expect(await offlineDb.villages.count()).toBe(12);
    expect(haversineKm(17.2245, 79.1322, 17.2245, 79.1322)).toBe(0);
    expect(haversineKm(17.2245, 79.1322, 17.0575, 79.2684)).toBeGreaterThan(15);
  });

  it('T-042 verifies salted PBKDF2 offline PIN, enforces 5-attempt lockout, and enforces offline window', async () => {
    await saveOfflineWorkerSession(offlineDb, {
      user: { id: 'w-1', role: 'worker', name: 'Kavita Devi', lang_pref: 'hi', status: 'active' },
      pin: '4829',
      offlineMaxDays: 7,
      nowIso: '2026-11-29T00:00:00Z',
    });

    const ok = await verifyOfflinePin(offlineDb, '4829', new Date('2026-11-30T00:00:00Z'));
    expect(ok.ok).toBe(true);

    const expired = await verifyOfflinePin(offlineDb, '4829', new Date('2026-12-08T00:00:00Z'));
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.reason).toBe('expired');

    for (let i = 1; i <= 5; i++) {
      const fail = await verifyOfflinePin(offlineDb, '1111', new Date('2026-11-30T00:00:00Z'));
      expect(fail.ok).toBe(false);
      if (!fail.ok && i === 5) expect(fail.reason).toBe('locked');
    }
  });

  it('T-043 registers patient offline and detects likely duplicates by name+village or phone', async () => {
    const pt = await registerPatientOffline(offlineDb, {
      name: 'Sunita Devi',
      sex: 'F',
      age_value: 34,
      age_unit: 'years',
      village: 'Kothapally',
      phone: '9876500111',
      phone_owner: 'self',
      shared_phone: false,
      preferred_lang: 'hi',
      allergies: '',
      is_pregnant: false,
      postpartum_weeks: null,
    });
    const all = await offlineDb.patients.toArray();
    expect(findPatientDuplicates(all, { name: 'Sunita Devi', village: 'Kothapally', phone: '' })).toHaveLength(1);
    expect(findPatientDuplicates(all, { name: 'Other', village: 'Veliminedu', phone: '9876500111' })).toHaveLength(1);
    expect(pt.client_patient_id.length).toBeGreaterThan(10);
  });

  it('T-044..T-049 runs end-to-end worker intake with consent recording gate, draft recovery, and RED triage band in <1s', async () => {
    const workerUser = {
      id: 'w-demo',
      role: 'worker' as const,
      name: 'Kavita Demo',
      lang_pref: 'en' as const,
      status: 'active',
    };

    const view = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/worker']}>
          <App initialUser={workerUser} />
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('start-new-visit-btn')).toBeInTheDocument());
    act(() => {
      fireEvent.click(screen.getByTestId('start-new-visit-btn'));
    });

    // Register synthetic patient
    await waitFor(() => expect(screen.getByTestId('patient-register-form')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: 'Lakshmi Demo' } });
    fireEvent.change(screen.getByLabelText(/^Age$/i), { target: { value: '52' } });
    act(() => {
      fireEvent.click(screen.getByTestId('reg-submit-btn'));
    });

    // T-044 Consent: choose decline_recording -> verify recorder is hidden
    await waitFor(() => expect(screen.getByTestId('consent-step')).toBeInTheDocument());
    act(() => {
      fireEvent.click(screen.getByTestId('consent-choice-decline-recording'));
    });

    await waitFor(() => expect(screen.getByTestId('audio-consent-declined')).toBeInTheDocument());
    expect(screen.queryByTestId('audio-record-btn')).not.toBeInTheDocument();

    // Tap symptom + proceed to Danger Signs step
    fireEvent.click(screen.getByTestId('symptom-btn-chest_pain'));
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));

    await waitFor(() => expect(screen.getByTestId('danger-signs-step')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('ds-chest_pain-yes'));

    // Unmount mid-intake and remount to confirm T-048 autosave draft recovery on reload!
    view.unmount();
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/worker']}>
          <App initialUser={workerUser} />
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('danger-signs-step')).toBeInTheDocument());
    expect(screen.getByTestId('ds-chest_pain-yes')).toHaveAttribute('aria-pressed', 'true');

    // Proceed to Vitals (T-047) -> confirm provisional RED banner updates immediately
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => expect(screen.getByTestId('vitals-step')).toBeInTheDocument());
    expect(screen.getByTestId('provisional-triage-banner')).toHaveTextContent('EMERGENCY');

    fireEvent.change(screen.getByLabelText(/Oxygen level/i), { target: { value: '89' } });
    fireEvent.click(screen.getByTestId('avpu-alert'));

    // Review -> Submit (< 1s local evaluation)
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => expect(screen.getByTestId('intake-review-step')).toBeInTheDocument());

    const t0 = performance.now();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Submit/i }));
    });
    await waitFor(() => expect(screen.getByTestId('triage-result-screen')).toBeInTheDocument());
    expect(performance.now() - t0).toBeLessThan(1000);

    expect(screen.getByTestId('triage-band-RED')).toHaveTextContent('EMERGENCY');
    expect(screen.getByTestId('safety-banner')).toBeInTheDocument();
    expect(screen.getByTestId('open-emergency-btn')).toBeInTheDocument();

    const orderedOutbox = await getOrderedPendingOutbox(offlineDb);
    const intakeEvt = orderedOutbox.find((e) => e.type === 'intake_submitted');
    expect(intakeEvt?.priority).toBe(0);
  });

  it('Check #3 renders only adult danger signs on adult pathway and only child danger signs on child pathway', () => {
    const adultView = render(
      <I18nextProvider i18n={i18n}>
        <DangerSignsStep activePathways={['adult']} answers={{}} onAnswer={() => undefined} />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('ds-row-chest_pain')).toBeInTheDocument();
    expect(screen.getByTestId('ds-row-severe_breathing_difficulty')).toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-child_unable_to_drink_breastfeed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-neonate_not_feeding')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-maternal_vaginal_bleeding')).not.toBeInTheDocument();
    adultView.unmount();

    render(
      <I18nextProvider i18n={i18n}>
        <DangerSignsStep activePathways={['child']} answers={{}} onAnswer={() => undefined} />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('ds-row-child_unable_to_drink_breastfeed')).toBeInTheDocument();
    expect(screen.getByTestId('ds-row-child_vomits_everything')).toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-chest_pain')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-neonate_not_feeding')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-row-maternal_vaginal_bleeding')).not.toBeInTheDocument();
  });

  it('S1 keeps outbox events "Waiting to send" until server /sync/push acknowledges, then marks "Sent"', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    // First simulate server unreachable/503 -> must remain Waiting to send
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            server_time: '2026-12-05T15:30:00Z',
            results: [{ client_event_id: 'evt-honesty-1', status: 'applied', sync_seq: 1 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    await enqueueOutboxEvent(offlineDb, {
      client_event_id: 'evt-honesty-1',
      type: 'intake_submitted',
      entity_id: 'ep-honesty-1',
      priority: 0,
      device_time: '2026-12-04T10:00:00Z',
      payload: {},
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <SyncCenterPanel />
        </MemoryRouter>
      </I18nextProvider>,
    );

    const list = await screen.findByTestId('sync-outbox-list');
    expect(list).toBeInTheDocument();
    expect(screen.getByTestId('status-chip-pending')).toHaveTextContent('Waiting to send');
    expect(screen.queryByTestId('status-chip-synced')).not.toBeInTheDocument();

    // First click: server returns 503 -> stays Waiting to send
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send now/i }));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/queued/i));
    expect(screen.getByTestId('status-chip-pending')).toHaveTextContent('Waiting to send');
    expect(screen.queryByTestId('status-chip-synced')).not.toBeInTheDocument();

    // Second click: server acknowledges applied -> becomes Sent
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send now/i }));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('status-chip-synced')).toHaveTextContent('Sent'));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect((await getOrderedPendingOutbox(offlineDb)).length).toBe(0);
  });

  it('Check #5 hides demo self-registration by default and enables it with Demo mode ribbon only when VITE_DEMO_MODE=true', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', db: 'ok', asr_mode: 'mock' }), { status: 200 }),
    );

    // Default (VITE_DEMO_MODE unset / false): shortcut & ribbon MUST NOT render
    const prodView = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AuthProvider initialUser={null}>
            <LoginPage />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('health-ok')).toBeInTheDocument());
    expect(screen.queryByTestId('demo-mode-ribbon')).not.toBeInTheDocument();
    expect(screen.queryByTestId('demo-worker-register-card')).not.toBeInTheDocument();
    prodView.unmount();

    // Enabled only when VITE_DEMO_MODE=true
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AuthProvider initialUser={null}>
            <LoginPage />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('demo-mode-ribbon')).toBeInTheDocument());
    expect(screen.getByTestId('demo-worker-register-card')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Worker name/i), { target: { value: 'Kavita Demo' } });
    fireEvent.change(screen.getByLabelText(/Set 4–6 digit offline PIN/i), { target: { value: '4829' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-worker-register-submit'));
      await Promise.resolve();
    });

    await waitFor(async () => {
      const sess = await offlineDb.session.get('active');
      expect(sess?.name).toBe('Kavita Demo');
      expect(sess?.role).toBe('worker');
    });
  });
});
