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
    expect(fetchSpy).toHaveBeenCalled();
  });
});
