import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/core/auth/AuthContext';
import i18n from '../src/core/i18n';
import AdminHome from '../src/modules/admin/AdminHome';

describe('S6 Admin Aggregates & Mock Doctor Verification', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('renders counts by level, care-completion rate, and mock doctor verification result in demo mode', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/v1/admin/summary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              prototype_label: 'Prototype / synthetic',
              episodes_total: 4,
              by_level: { RED: 1, YELLOW: 2, GREEN: 1 },
              tasks_total: 4,
              tasks_done: 3,
              care_completion_rate: 75.0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.endsWith('/api/v1/admin/verify-doctor-mock') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              prototype_label: 'Prototype — mock registry',
              registration_number: 'TSMC-DEMO-2026',
              state_council: 'TSMC',
              decision: 'approved',
              rule_id: 'doc.verify.auto_match',
              matched_name: 'Dr. Arjun Rao (Demo)',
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
              id: 'a-1',
              role: 'admin',
              name: 'District Admin',
              lang_pref: 'en',
              status: 'approved',
            }}
          >
            <AdminHome />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('admin-summary-card')).toBeInTheDocument());
    expect(screen.getByTestId('admin-completion-rate')).toHaveTextContent('75%');
    expect(screen.getByTestId('admin-count-red')).toHaveTextContent('1');
    expect(screen.getByTestId('admin-count-yellow')).toHaveTextContent('2');
    expect(screen.getByTestId('admin-count-green')).toHaveTextContent('1');

    await act(async () => {
      fireEvent.click(screen.getByTestId('verify-doctor-mock-btn'));
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.getByTestId('verify-doctor-result')).toBeInTheDocument());
    expect(screen.getByTestId('verify-doctor-result')).toHaveTextContent('doc.verify.auto_match');
    expect(screen.getByTestId('verify-doctor-result')).toHaveTextContent('Prototype — mock registry');
  });
});
