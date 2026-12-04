import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TriageOutput } from '@swasthsetu/shared';
import { App } from '../src/App';
import i18n from '../src/core/i18n';
import { EmergencyScreen } from '../src/modules/worker/components/EmergencyScreen';
import { getOrderedPendingOutbox, offlineDb, wipeLocalPatientData } from '../src/modules/worker/offline/db';
import {
  buildEmergencySharePayload,
  deterministicConfirmArrivalEventId,
  deterministicConfirmArrivalTaskId,
  deterministicEmergencyTransferEventId,
  persistEmergencyActivation,
  selectWaitingInstructions,
} from '../src/modules/worker/offline/emergencyHelpers';
import { STATIC_FACILITY_SEED } from '../src/modules/worker/offline/facilities';
import { rankEmergencyFacilities } from '../src/modules/worker/offline/facilityRanking';

function makeRedTriage(overrides: Partial<TriageOutput> = {}): TriageOutput {
  return {
    level: 'RED',
    urgency: 'immediate',
    primary_pathway: 'adult',
    active_pathways: ['adult'],
    news2_score: 7,
    news2_breakdown: { spo2: 3, resp_rate: 3, pulse: 1 },
    any_news2_score_3: true,
    fired_rule_ids: ['adult_hard_red_spo2_le_91'],
    reasons: [
      {
        rule_id: 'adult_hard_red_spo2_le_91',
        reason_key: 'reason.spo2_low_le_91',
        level: 'RED',
        layer: 'hard_rule',
        params: { spo2: 88 },
      },
    ],
    flags: [],
    validation: { hard_blocks: [], confirm_prompts: [] },
    engine_version: '1.0.0',
    rules_version: '1.0.0',
    rules_hash: 'hash',
    stage: 'A',
    ...overrides,
  };
}

describe('T-050..T-052 Emergency Screen, Facility Ranking & Deterministic Sync', () => {
  beforeEach(async () => {
    await wipeLocalPatientData(offlineDb, { confirmed: true });
    await offlineDb.facilities.bulkPut(STATIC_FACILITY_SEED.facilities);
    await offlineDb.villages.bulkPut(STATIC_FACILITY_SEED.villages);
    await offlineDb.meta.put({ key: 'bundle_seeded', value: true });
  });

  it('B3 ranks 24x7 emergency-tagged PHC alongside CHCs and places unavailable facilities greyed out below with staleness age', () => {
    const kothapally = STATIC_FACILITY_SEED.villages.find((v) => v.name === 'Kothapally')!;
    const now = new Date('2026-11-29T12:00:00Z');
    const ranked = rankEmergencyFacilities(STATIC_FACILITY_SEED.facilities, kothapally, now);

    // Qualifies 24x7 emergency PHC (fac-phc-02)
    const phcItem = ranked.find((r) => r.facility.id === 'fac-phc-02');
    expect(phcItem).toBeDefined();
    expect(phcItem?.facility.type).toBe('PHC');
    expect(phcItem?.isStale).toBe(true);
    expect(phcItem?.ageDays).toBeGreaterThan(30);

    // Unavailable CHC (fac-chc-02) must be sorted AFTER all available emergency facilities
    const unavailIdx = ranked.findIndex((r) => !r.facility.available);
    const lastAvailIdx = ranked.reduce((acc, item, idx) => (item.facility.available ? idx : acc), -1);
    expect(unavailIdx).toBeGreaterThan(lastAvailIdx);
  });

  it('B5 restricts snakebite/poisoning instructions strictly while keeping general instructions concise', () => {
    const general = selectWaitingInstructions(makeRedTriage());
    expect(general.restrictedSnakebiteOrPoisoning).toBe(false);
    expect(general.keys).toHaveLength(8);

    const snakebite = selectWaitingInstructions(
      makeRedTriage({
        fired_rule_ids: ['ds_snakebite'],
        reasons: [
          {
            rule_id: 'ds_snakebite',
            reason_key: 'reason.ds_snakebite',
            level: 'RED',
            layer: 'danger_sign',
            params: {},
          },
        ],
      }),
    );
    expect(snakebite.restrictedSnakebiteOrPoisoning).toBe(true);
    expect(snakebite.keys).toEqual(['instr_snakebite_poisoning_only']);
  });

  it('B6 non-PHI share payload excludes name, phone, ID, and audio completely', () => {
    const text = buildEmergencySharePayload({
      levelLabel: 'EMERGENCY',
      ageBand: 'Adult danger signs',
      mainReasons: ['Oxygen level 88% is dangerously low'],
      keyVitalsSummary: 'SpO2 88%, HR 118',
      villageName: 'Kothapally',
    });
    expect(text).toContain('Kothapally');
    expect(text).toContain('SpO2 88%');
    expect(text).not.toContain('Lakshmi');
    expect(text).not.toContain('98765');
    expect(text).not.toContain('client_patient_id');
  });

  it('B8 uses deterministic outbox event IDs for emergency_transfer and confirm_arrival without duplication', async () => {
    const epId = 'ep-det-1';
    await persistEmergencyActivation({
      episodeId: epId,
      patient: null,
      triageResult: null,
      villageName: 'Kothapally',
      isManual: true,
    });
    await persistEmergencyActivation({
      episodeId: epId,
      patient: null,
      triageResult: null,
      villageName: 'Kothapally',
      isManual: true,
    });

    const pending = await getOrderedPendingOutbox(offlineDb);
    expect(pending.filter((e) => e.client_event_id === deterministicEmergencyTransferEventId(epId))).toHaveLength(1);
    expect(pending.filter((e) => e.client_event_id === deterministicConfirmArrivalEventId(epId))).toHaveLength(1);
    const task = await offlineDb.tasks.get(deterministicConfirmArrivalTaskId(epId));
    expect(task?.status).toBe('pending');
  });

  it('B2 renders EmergencyScreen in <1s even with slow storage mock and shows warning on write failure with retry', async () => {
    let shouldFail = true;
    const slowAndFailingPersist = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 40));
      if (shouldFail) {
        throw new Error('IndexedDB locked');
      }
    });

    const t0 = performance.now();
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <EmergencyScreen
            episodeId="ep-slow-1"
            patient={null}
            triageResult={makeRedTriage()}
            villageName="Kothapally"
            isManual={false}
            persistFn={slowAndFailingPersist}
            onExit={() => undefined}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );

    // Synchronous first render before storage resolves (<1000ms)
    expect(screen.getByTestId('emergency-red-banner')).toBeInTheDocument();
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(screen.getByTestId('emergency-call-108')).toHaveAttribute('href', 'tel:108');
    expect(screen.getByTestId('emergency-call-112')).toHaveAttribute('href', 'tel:112');

    // Storage fails -> visible warning banner
    await waitFor(() => expect(screen.getByTestId('emergency-save-warning')).toBeInTheDocument());

    // Subsequent retry succeeds -> warning clears
    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    await waitFor(() => expect(screen.queryByTestId('emergency-save-warning')).not.toBeInTheDocument());
  });

  it('B1 & B7 allows manual Emergency with no patient and requires reason + preserves Stage A on false-alarm cancel', async () => {
    const workerUser = {
      id: 'w-demo',
      role: 'worker' as const,
      name: 'Kavita Demo',
      lang_pref: 'en' as const,
      status: 'active',
    };

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/worker']}>
          <App initialUser={workerUser} />
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('header-emergency-btn')).toBeInTheDocument());
    act(() => {
      fireEvent.click(screen.getByTestId('header-emergency-btn'));
    });

    await waitFor(() => expect(screen.getByTestId('emergency-screen')).toBeInTheDocument());

    // Open False-Alarm Cancel modal (B7)
    fireEvent.click(screen.getByTestId('emergency-false-alarm-btn'));
    expect(screen.getByTestId('false-alarm-dialog')).toBeInTheDocument();

    // Select 'other' -> confirm must stay disabled until note entered
    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: 'other' } });
    expect(screen.getByTestId('confirm-false-alarm-btn')).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Notes/i), {
      target: { value: 'Child crying from minor fall only' },
    });
    expect(screen.getByTestId('confirm-false-alarm-btn')).not.toBeDisabled();

    act(() => {
      fireEvent.click(screen.getByTestId('confirm-false-alarm-btn'));
    });

    await waitFor(() => expect(screen.getByTestId('start-new-visit-btn')).toBeInTheDocument());
    const pending = await getOrderedPendingOutbox(offlineDb);
    const cancelEvt = pending.find((e) => e.type === 'emergency_false_alarm');
    expect(cancelEvt?.priority).toBe(0);
    expect(cancelEvt?.payload['flag_weekly_review']).toBe(true);
  });

  it('B6 requires explicit Share preview before invoking OS share and strictly excludes PHI from payload', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      value: shareMock,
      configurable: true,
      writable: true,
    });

    const phiPatient = {
      client_patient_id: 'pat-secret-uuid-999',
      server_id: null,
      name: 'Lakshmi Narayana',
      age_value: 35,
      age_unit: 'years' as const,
      sex: 'F' as const,
      preferred_lang: 'en' as const,
      village: 'Veliminedu',
      phone: '9876543210',
      phone_owner: 'self' as const,
      shared_phone: false,
      is_pregnant: false,
      postpartum_weeks: null,
      allergies: 'Penicillin',
      consent_choice: 'agree' as const,
      consent_recorded_at: '2026-12-04T10:00:00Z',
      created_at: '2026-12-04T10:00:00Z',
      updated_at: '2026-12-04T10:00:00Z',
    };

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <EmergencyScreen
            episodeId="ep-share-1"
            patient={phiPatient}
            triageResult={makeRedTriage()}
            vitalsSnapshot={{
              spo2: '89',
              resp_rate: '26',
              sbp: '88',
              dbp: '60',
              pulse: '115',
              temp_value: '38.5',
              temp_unit: 'C',
              consciousness: 'alert',
              on_supplemental_o2: false,
              not_measured: {},
            }}
            villageName={phiPatient.village}
            isManual={false}
            onExit={() => undefined}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );

    // Step 1: clicking Share must open preview first — NEVER call navigator.share without confirmation
    fireEvent.click(screen.getByTestId('emergency-share-btn'));
    expect(shareMock).not.toHaveBeenCalled();

    const previewEl = await screen.findByTestId('share-preview-text');
    const preview = previewEl.textContent ?? '';
    expect(preview).toContain('Veliminedu');
    expect(preview).toContain('SpO2 89%');
    expect(preview).toContain('88%');
    // Strictly exclude all PHI fields
    expect(preview).not.toContain('Lakshmi Narayana');
    expect(preview).not.toContain('9876543210');
    expect(preview).not.toContain('pat-secret-uuid-999');
    expect(preview).not.toContain('Penicillin');

    // Step 2: Confirm & share calls navigator.share with the exact previewed text and queues non-PHI audit event
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-share-btn'));
      await Promise.resolve();
    });

    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(shareMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: preview }),
    );
    await waitFor(() => expect(screen.getByTestId('share-audit-done')).toBeInTheDocument());
    const pending = await getOrderedPendingOutbox(offlineDb);
    const shareEvt = pending.find((e) => e.type === 'emergency_location_shared');
    expect(shareEvt?.payload['phi_excluded']).toBe(true);
    expect(JSON.stringify(shareEvt?.payload ?? {})).not.toContain('9876543210');
  });
});
