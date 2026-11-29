import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import i18n, { formatClinicalDate, switchLanguage } from '../src/core/i18n';
import { Header, SafetyBanner, TranscriptBanner, Wizard, FormField } from '../src/core/ui';

describe('M1 Core Web Foundation', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await switchLanguage('en');
  });

  it('switches UI language instantaneously between en, hi, te without reload', async () => {
    render(
      <MemoryRouter>
        <Header roleLabel="Worker" pendingSyncCount={2} showEmergencyButton />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('header-emergency-btn')).toHaveTextContent('Emergency');
    fireEvent.click(screen.getByTestId('lang-btn-hi'));
    await waitFor(() => {
      expect(screen.getByTestId('header-emergency-btn')).toHaveTextContent('आपातकाल');
      expect(document.documentElement.lang).toBe('hi');
    });

    fireEvent.click(screen.getByTestId('lang-btn-te'));
    await waitFor(() => {
      expect(screen.getByTestId('header-emergency-btn')).toHaveTextContent('అత్యవసరం');
      expect(document.documentElement.lang).toBe('te');
    });
  });

  it('enforces role guards on protected route groups', async () => {
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <App
          initialUser={{
            id: 'u1',
            role: 'worker',
            name: 'Lakshmi',
            lang_pref: 'te',
            status: 'approved',
          }}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toHaveTextContent('permission');
    });
  });

  it('allows matching role into lazy module route', async () => {
    render(
      <MemoryRouter initialEntries={['/worker']}>
        <App
          initialUser={{
            id: 'u1',
            role: 'worker',
            name: 'Lakshmi',
            lang_pref: 'te',
            status: 'approved',
          }}
        />
      </MemoryRouter>,
    );

    await waitFor(
      () => {
        expect(screen.getByTestId('safety-banner')).toBeInTheDocument();
      },
      { timeout: 4000 },
    );
  });

  it('renders safety banners, wizard step bar, form field, and Latin digits dates', () => {
    render(
      <MemoryRouter>
        <SafetyBanner />
        <TranscriptBanner />
        <Wizard currentStep={2} steps={['Complaint', 'Danger signs', 'Vitals']}>
          <FormField id="spo2" label="Oxygen level" unit="%" helper="Normal >= 96" />
        </Wizard>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('safety-banner')).toHaveTextContent('Not a diagnosis');
    expect(screen.getByTestId('transcript-banner')).toHaveTextContent('may contain errors');
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
    expect(screen.getByLabelText(/Oxygen level/)).toBeInTheDocument();

    const formatted = formatClinicalDate('2026-11-28T10:00:00Z', 'hi');
    expect(formatted).toMatch(/[0-9]/);
  });

  it('renders triage reason strings with Latin variables across en, hi, and te (T-036)', async () => {
    const enMsg = i18n.t('reason.spo2_low_le_91', { ns: 'triage', spo2: 89 });
    expect(enMsg).toContain('89%');

    await switchLanguage('hi');
    const hiMsg = i18n.t('reason.spo2_low_le_91', { ns: 'triage', spo2: 89 });
    expect(hiMsg).toContain('89%');
    expect(hiMsg).toMatch(/[\u0900-\u097F]/);

    await switchLanguage('te');
    const teMsg = i18n.t('reason.spo2_low_le_91', { ns: 'triage', spo2: 89 });
    expect(teMsg).toContain('89%');
    expect(teMsg).toMatch(/[\u0C00-\u0C7F]/);
  });
});
