import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/core/auth/AuthContext';
import i18n, { switchLanguage } from '../src/core/i18n';
import DoctorHome from '../src/modules/doctor/DoctorHome';

describe('S2 Doctor Dashboard', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await switchLanguage('en');
  });

  it('renders RED banner, RED-first queue, multilingual triage reasons, sample transcript, and claim lock', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/v1/doctor/queue')) {
        return Promise.resolve(
          new Response(
          JSON.stringify({
            items: [
              {
                episode_id: 'ep-red-1',
                patient_id: 'pt-1',
                patient_name: 'Sunita Devi',
                short_code: 'PT-01',
                age_summary: '54y',
                sex: 'F',
                pathway: 'adult',
                current_level: 'RED',
                status: 'emergency_transfer',
                is_emergency: true,
                claimed_by: null,
                claim_expires_at: null,
                news2_score: 12,
                fired_rules: ['adult_hard_red_spo2_le_91'],
                created_at: '2026-12-05T10:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
        );
      }
      if (url.endsWith('/api/v1/episodes/ep-red-1')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              scope: 'FULL_CLINICAL',
              episode: {
                episode_id: 'ep-red-1',
                patient_id: 'pt-1',
                patient_name: 'Sunita Devi',
                short_code: 'PT-01',
                age_summary: '54y',
                sex: 'F',
                status: 'emergency_transfer',
                pathway: 'adult',
                current_level: 'RED',
                is_emergency: true,
                claimed_by: null,
                vitals: [
                  { spo2: 89, pulse: 115, sbp: 88, resp_rate: 26, temp_c: 38.5, consciousness: 'alert' },
                ],
                danger_signs: { chest_pain: 'yes' },
                triage_results: [
                  {
                    id: 'tr-1',
                    stage: 'A',
                    level: 'RED',
                    news2_score: 12,
                    fired_rules: ['adult_hard_red_spo2_le_91'],
                    reasons: [
                      {
                        rule_id: 'adult_hard_red_spo2_le_91',
                        reason_key: 'triage.reason.spo2_low_le_91',
                        level: 'RED',
                        params: { spo2: 89 },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/v1/episodes/ep-red-1/claim') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              episode_id: 'ep-red-1',
              status: 'emergency_transfer',
              claimed_by: 'doc-1',
              claim_expires_at: '2026-12-05T10:30:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/v1/episodes/ep-red-1/prescriptions') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              prescription: {
                id: 'rx-1',
                version_no: 1,
                body_text: 'Tab Paracetamol 500mg BD',
                sha256: 'abc1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd',
                footer_snapshot: {
                  doctor_name: 'Dr. Arjun Rao',
                  qualification: 'MBBS',
                  reg_number: 'TGMC-DEMO-2019-4412',
                },
                created_at: '2026-12-05T10:35:00Z',
              },
              episode_status: 'emergency_transfer',
              messages: {
                rendered_en: '[Prototype — Draft translation, pending native review]\nTab Paracetamol 500mg BD',
                rendered_hi: '[प्रोटोटाइप — मसौदा अनुवाद, मूल समीक्षा लंबित]\nTab Paracetamol 500mg BD',
                rendered_te: '[ప్రోటోటाइప్ — డ్రాఫ్ట్ అనువాదం, స్థానిక సమీక్ష పెండింగ్‌లో ఉంది]\nTab Paracetamol 500mg BD',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AuthProvider
            initialUser={{
              id: 'doc-1',
              role: 'doctor',
              name: 'Dr. Arjun Rao',
              lang_pref: 'en',
              status: 'approved',
            }}
          >
            <DoctorHome />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('doctor-red-banner')).toBeInTheDocument());
    expect(screen.getByTestId('queue-item-ep-red-1')).toHaveAttribute('data-level', 'RED');

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-case-ep-red-1'));
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.getByTestId('doctor-case-view')).toBeInTheDocument());
    expect(screen.getByTestId('safety-banner')).toBeInTheDocument();
    expect(screen.getByTestId('transcript-banner')).toBeInTheDocument();
    expect(screen.getByTestId('doctor-case-reasons')).toHaveTextContent('89%');

    // Switch viewer language to Hindi -> triage reason translates immediately
    await act(async () => {
      await switchLanguage('hi');
    });
    expect(screen.getByTestId('doctor-case-reasons')).toHaveTextContent(/89%/);
    expect(screen.getByTestId('doctor-case-reasons').textContent).toMatch(/[\u0900-\u097F]/);

    // Claim lock
    await act(async () => {
      fireEvent.click(screen.getByTestId('claim-case-btn'));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('case-claimed-badge')).toBeInTheDocument());

    // S3: Submit verbatim prescription + test + follow-up
    await waitFor(() => expect(screen.getByTestId('prescription-form')).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('rx-body-input'), {
      target: { value: 'Tab Paracetamol 500mg BD' },
    });
    fireEvent.change(screen.getByTestId('rx-test-input'), { target: { value: 'CBC' } });
    fireEvent.change(screen.getByTestId('rx-followup-input'), { target: { value: '2026-12-08' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('rx-submit-btn'));
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.getByTestId('submitted-prescription-card')).toBeInTheDocument());
    expect(screen.getByTestId('rx-sha256')).toHaveTextContent('SHA-256: abc12345');
    expect(screen.getByTestId('rx-multilingual-messages')).toHaveTextContent('Tab Paracetamol 500mg BD');
    expect(fetchSpy).toHaveBeenCalled();
  });
});
