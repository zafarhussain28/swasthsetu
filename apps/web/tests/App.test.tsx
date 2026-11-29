import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import '../src/core/i18n';

describe('App health integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders API health status when reachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', db: 'ok', asr_mode: 'mock' }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <App
          initialUser={null}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-ok')).toHaveTextContent('API: ok | DB: ok | ASR: mock');
    });
  });
});
