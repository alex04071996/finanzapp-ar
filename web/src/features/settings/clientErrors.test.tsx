import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientErrorItem } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { ClientErrorsSection, dmyHm } from './ClientErrorsSection';

// Fix C1 — Ajustes → "Errores de la app" (solo lectura).

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const E = (over: Partial<ClientErrorItem> = {}): ClientErrorItem => ({
  id: 'e1', client_id: 'c1', occurred_at: '2026-11-26T16:01:17.128Z', received_at: '2026-11-26T16:05:00.000Z',
  message: 'Rendered more hooks than during the previous render.', stack: 'updateRef@1:670354\nCardDetailScreen@1:1505746',
  component_stack: '\n    at CardDetailScreen', screen: '(app)/credit/[cardId]', app_version: '1.8.0', platform: 'android',
  fatal: true, source: 'global', ...over,
});

function mount(items: ClientErrorItem[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      calls.push(url);
      return Promise.resolve(new Response(JSON.stringify({ items, retention_days: 90, max_per_user: 500 }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }),
  );
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ClientErrorsSection />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Errores de la app', () => {
  it('lista fecha, versión, pantalla, origen y mensaje; la traza se despliega', async () => {
    const user = userEvent.setup();
    const calls = mount([E(), E({ id: 'e2', fatal: false, source: 'test', message: 'ErrorDePrueba: Error de prueba provocado desde Ajustes', stack: null, component_stack: null, screen: '(app)/settings' })]);
    const list = await screen.findByRole('list', { name: 'Errores de la app' });
    expect(calls[0]).toBe('/api/client-errors');
    expect(screen.getByText(/Se conservan 90 días, hasta 500/)).toBeTruthy();
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Fatal')).toBeTruthy();
    expect(within(items[0]!).getByText('(app)/credit/[cardId]')).toBeTruthy();
    expect(within(items[0]!).getByText('26/11/2026 10:01')).toBeTruthy();
    expect(within(items[1]!).getByText('Prueba')).toBeTruthy();
    expect(within(items[1]!).getByText('Sin traza')).toBeTruthy();
    await user.click(within(items[0]!).getByText('Ver traza'));
    expect(within(items[0]!).getByText(/CardDetailScreen@1:1505746/)).toBeTruthy();
  });

  it('vacío', async () => {
    mount([]);
    expect(await screen.findByText('Sin errores registrados.')).toBeTruthy();
  });

  it('hora en la zona de la instancia', () => {
    expect(dmyHm('2026-11-26T05:30:00.000Z')).toBe('25/11/2026 23:30');
  });
});
