import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/core/auth/AuthContext';
import i18n from '../src/core/i18n';
import PatientHome from '../src/modules/patient/PatientHome';
import WorkerHome from '../src/modules/worker/WorkerHome';

describe('S4 Worker Inbox & Patient Page', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows worker inbox message and marks "Told patient"', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/v1/patients')) {
        return Promise.resolve(
          new Response(JSON.stringify({ items: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.endsWith('/api/v1/worker/inbox')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'msg-1',
                  episode_id: 'ep-1',
                  patient_name: 'Sunita Devi',
                  short_code: 'PT-DEMO01',
                  rendered_en: '[Prototype — Draft translation, pending native review]\nTab Paracetamol 500mg',
                  rendered_hi: 'हिन्दी संदेश\nTab Paracetamol 500mg',
                  rendered_te: 'తెలుగు సందేశం\nTab Paracetamol 500mg',
                  rx_body_text: 'Tab Paracetamol 500mg',
                  rx_sha256: 'abc12345',
                  read_at: null,
                  created_at: '2026-12-05T10:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/v1/messages/msg-1/ack') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(JSON.stringify({ id: 'msg-1', read_at: '2026-12-05T10:05:00Z' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AuthProvider
            initialUser={{
              id: 'w-1',
              role: 'worker',
              name: 'Kavita Devi',
              lang_pref: 'en',
              status: 'approved',
            }}
          >
            <WorkerHome />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );

    // Switch to Inbox tab
    const inboxTabBtn = await screen.findByRole('button', { name: /Inbox/i });
    fireEvent.click(inboxTabBtn);

    await waitFor(() => expect(screen.getByTestId('inbox-msg-msg-1')).toBeInTheDocument());
    expect(screen.getByTestId('inbox-msg-msg-1')).toHaveTextContent('Tab Paracetamol 500mg');

    await act(async () => {
      fireEvent.click(screen.getByTestId('mark-told-patient-btn-msg-1'));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('told-confirmed-msg-1')).toBeInTheDocument());
  });

  it('renders Patient next-step card, progress, and verbatim prescription', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/v1/patient/episodes')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  episode_id: 'ep-1',
                  patient_name: 'Sunita Devi',
                  status: 'care_plan',
                  current_level: 'YELLOW',
                  next_step: 'CBC',
                  progress: { done: 0, total: 2 },
                  tasks: [
                    { id: 't1', type: 'get_test', status: 'open', due_at: null, evidence: { test_name: 'CBC' } },
                    { id: 't2', type: 'follow_up_visit', status: 'open', due_at: null, evidence: {} },
                  ],
                  messages: [
                    {
                      id: 'm1',
                      rendered_en: '[Prototype — Draft translation, pending native review]\nCBC test advised',
                      rendered_hi: 'CBC जांच',
                      rendered_te: 'CBC పరీక్ష',
                      created_at: '2026-12-05T10:00:00Z',
                    },
                  ],
                  prescription: {
                    body_text: 'Tab Azithromycin 500mg OD',
                    sha256: 'deadbeef1234567890abcdef',
                    footer_snapshot: { doctor_name: 'Dr. Arjun Rao' },
                  },
                },
              ],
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
              id: 'p-1',
              role: 'patient',
              name: 'Sunita Devi',
              lang_pref: 'en',
              status: 'approved',
            }}
          >
            <PatientHome />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('patient-next-step-card')).toBeInTheDocument());
    expect(screen.getByTestId('patient-next-step-card')).toHaveTextContent('CBC');
    expect(screen.getByTestId('patient-progress')).toHaveTextContent('0 of 2');
    expect(screen.getByTestId('patient-prescription-card')).toHaveTextContent('Tab Azithromycin 500mg OD');
  });
});
