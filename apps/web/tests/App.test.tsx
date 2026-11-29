import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

describe('App skeleton', () => {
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
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-ok')).toHaveTextContent('API: ok | DB: ok | ASR: mock');
    });
  });

  it('renders offline/error state when API fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));

    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-error')).toHaveTextContent('Network down');
    });
  });
});
