import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RecurringSuggestion, RecurringSuggestionsResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { SuggestionsSection } from './SuggestionsSection';
import { formFromRequest } from './labels';

// Fase 12-3 — Recurrentes → Sugerencias: lista con sus apariciones; «Crear recurrente» abre el
// formulario PRELLENADO y no crea nada hasta guardar; «Descartar» pide confirmación;
// «Buscar ahora» corre la detección.

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
  // Radix (selects del formulario) mide con ResizeObserver; jsdom no lo trae.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const S = (over: Partial<RecurringSuggestion> = {}): RecurringSuggestion => ({
  id: 's1', direction: 'expense', source: 'debit', account: { id: 'a1', name: 'Nómina', archived: false }, card: null,
  description: 'NETFLIX.COM folio 1001', frequency: 'monthly', amount: '219.00', next_date: '2026-12-10', category: 'SUSCRIPCIONES',
  occurrences: [
    { source: 'debit', id: 'm3', date: '2026-11-10', amount: '219.00', description: 'NETFLIX.COM folio 1001' },
    { source: 'debit', id: 'm2', date: '2026-10-10', amount: '219.00', description: 'NETFLIX.COM folio 0990' },
    { source: 'debit', id: 'm1', date: '2026-09-10', amount: '219.00', description: 'NETFLIX.COM folio 0901' },
  ],
  first_seen_at: '2026-12-05T09:45:00.000Z', ...over,
});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mount(list: RecurringSuggestionsResponse) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method });
      if (url === '/api/recurring/suggestions' && method === 'GET') return Promise.resolve(json(200, list));
      if (url === '/api/recurring/suggestions/scan') return Promise.resolve(json(200, { ...list, new_count: 1 }));
      if (url.endsWith('/template')) {
        return Promise.resolve(json(200, { template: { kind: 'debit_expense', account_id: 'a1', description: 'NETFLIX.COM folio 1001', amount: 219, category: 'SUSCRIPCIONES', frequency: 'monthly', start_date: '2026-12-10', end_type: 'none', mode: 'confirm' } }));
      }
      if (url.endsWith('/dismiss')) return Promise.resolve(json(200, { id: 's1', dismissed: true }));
      if (url === '/api/recurring/preview') return Promise.resolve(json(200, { dates: ['2026-12-10'] }));
      return Promise.resolve(json(200, []));
    }),
  );
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const notices: string[] = [];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <SuggestionsSection onNotice={(m) => notices.push(m)} />
    </QueryClientProvider>,
  );
  return { calls, notices };
}

describe('Recurrentes → Sugerencias', () => {
  it('muestra descripción, cuenta, monto, frecuencia, próxima fecha y las apariciones', async () => {
    mount({ suggestions: [S(), S({ id: 's2', source: 'credit', account: null, card: { id: 'k1', name: 'Oro', archived: false }, description: 'SPOTIFY', amount: '99.00', frequency: 'semimonthly' })], last_scan_at: '2026-12-05T09:45:00.000Z' });
    const list = await screen.findByRole('list', { name: 'Sugerencias de recurrentes' });
    const [netflix, spotify] = within(list).getAllByRole('listitem').filter((li) => li.parentElement === list);
    expect(within(netflix!).getAllByText('NETFLIX.COM folio 1001')[0]!.tagName).toBe('P'); // título (y una aparición)
    expect(within(netflix!).getByText(/Nómina · Gasto · Suscripciones/)).toBeTruthy();
    expect(within(netflix!).getAllByText('$219.00')[0]!.tagName).toBe('DD'); // monto propuesto (y en cada aparición)
    expect(within(netflix!).getByText('Mensual')).toBeTruthy();
    expect(within(netflix!).getByText('10/12/2026')).toBeTruthy();
    expect(within(netflix!).getByText('Apariciones (3)')).toBeTruthy();
    expect(within(netflix!).getByRole('list', { name: 'Apariciones de NETFLIX.COM folio 1001' }).children).toHaveLength(3);
    expect(within(spotify!).getByText(/Oro · tarjeta/)).toBeTruthy();
    expect(screen.getByText(/Última búsqueda: 05\/12\/2026/)).toBeTruthy();
  });

  it('«Crear recurrente» abre el formulario prellenado y NO crea nada hasta guardar', async () => {
    const user = userEvent.setup();
    const { calls } = mount({ suggestions: [S()], last_scan_at: null });
    await user.click(await screen.findByRole('button', { name: 'Crear recurrente' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Nueva plantilla recurrente')).toBeTruthy();
    expect((within(dialog).getByRole('textbox', { name: 'Descripción' }) as HTMLInputElement).value).toBe('NETFLIX.COM folio 1001');
    expect(calls.some((c) => c.url.endsWith('/s1/template'))).toBe(true);
    expect(calls.some((c) => c.url === '/api/recurring/templates' && c.method === 'POST')).toBe(false);
  });

  it('«Descartar» pide confirmación y llama al API', async () => {
    const user = userEvent.setup();
    const { calls, notices } = mount({ suggestions: [S()], last_scan_at: null });
    await user.click(await screen.findByRole('button', { name: 'Descartar' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getByText(/No volverá a aparecer/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/dismiss'))).toBe(false);
    await user.click(within(dlg).getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/recurring/suggestions/s1/dismiss' && c.method === 'POST')).toBe(true));
    await waitFor(() => expect(notices).toContain('Sugerencia descartada: no volverá a aparecer.'));
  });

  it('«Buscar ahora» corre la detección y dice cuántas son nuevas; sin sugerencias → aviso vacío', async () => {
    const user = userEvent.setup();
    const { calls } = mount({ suggestions: [], last_scan_at: null });
    expect(await screen.findByText(/Sin sugerencias por ahora/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Buscar ahora' }));
    expect(await screen.findByText('1 sugerencia nueva.')).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/recurring/suggestions/scan' && c.method === 'POST')).toBe(true);
  });

  it('prellenado: tipo, cuenta o tarjeta, monto fijo, categoría, frecuencia e inicio', () => {
    expect(formFromRequest({ kind: 'credit_purchase', card_id: 'k1', description: 'SPOTIFY', amount: 99, category: 'SUSCRIPCIONES', frequency: 'semimonthly', start_date: '2026-12-15', end_type: 'none', mode: 'confirm' })).toEqual({
      kind: 'credit_purchase', account_id: '', card_id: 'k1', description: 'SPOTIFY', variable: false, amount: '99.00', category: 'SUSCRIPCIONES',
      frequency: 'semimonthly', start_date: '2026-12-15', end_type: 'none', mode: 'confirm',
    });
  });
});
