import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrokersResponse, BrokerSummary, ExpectedDividendDto } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { notificationTarget } from '@/lib/notifications';
import { InvestmentsPage, parseInvestmentsSearch } from '@/features/investments/InvestmentsPage';
import { dividendConfigBody, dividendSummary, EXPECTED_KEY, validateDividendConfig } from './logic';

// Fase 10b-1 — dividendos esperados en la web: 15 títulos en A y 10 en B a 2.50 →
// 37.50 y 25.00; confirmar con el neto real (prellenado con el estimado) u omitir;
// la alerta abre la confirmación; "Paga dividendos" plegado en la emisora.

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const I = '33333333-3333-4333-8333-333333333333';
const WALMEX = { id: I, ticker: 'WALMEX*', name: null, type: 'stock' as const, market: 'BMV' as const };
const broker = (id: string, name: string): BrokerSummary => ({
  id, name, archived: false, note: null, cash: '100.00', positions_value: '900.00', total: '1000.00', dividends_pending: '0.00',
  realized_gain: '0.00', unrealized_gain: '0.00', last_trade: null, last_used_at: null, has_history: true,
});
const occ = (brokerId: string, name: string, titles: string, estimated: string): ExpectedDividendDto => ({
  key: `${brokerId}:${I}:2026-11`, broker: { id: brokerId, name }, instrument: WALMEX, month: '2026-11', due_date: '2026-11-15', titles, per_share: '2.5', estimated, due: true,
});
const LIST: BrokersResponse = {
  items: [broker(A, 'Casa A'), broker(B, 'Casa B')],
  positions: [],
  instruments: [{ ...WALMEX, last_price: null, has_history: true, pays_dividends: false, dividend_months: [], dividend_day: 15, dividend_per_share: null }],
  totals: { cash: '200.00', positions_value: '1800.00', total: '2000.00', dividends_pending: '0.00', realized_gain: '0.00', unrealized_gain: '0.00', oldest_price_date: null, unpriced_count: 0 },
  provider: { id: 'manual', active: false, last_run: null },
  expected_dividends: {
    pending: [occ(A, 'Casa A', '15', '37.50'), occ(B, 'Casa B', '10', '25.00')],
    upcoming: [{ ...occ(A, 'Casa A', '15', '37.50'), key: `${A}:${I}:2027-02`, month: '2027-02', due_date: '2027-02-15', due: false }],
  },
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function mount(path: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/brokers') return Promise.resolve(json(LIST));
    if (url.includes('/expected-dividends/confirm')) return Promise.resolve(json({ message: 'Dividendo de WALMEX* registrado (33.75)', broker: LIST.items[0], status: 'confirmed', dividend_id: 'd1' }));
    if (url.includes('/expected-dividends/skip')) return Promise.resolve(json({ message: 'Dividendo de WALMEX* omitido', broker: LIST.items[1], status: 'skipped', dividend_id: null }));
    if (url.startsWith('/api/instruments/')) return Promise.resolve(json({ ...LIST.instruments[0], pays_dividends: true }));
    return Promise.resolve(json([]));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({
    getParentRoute: () => root,
    path: '/investments',
    validateSearch: parseInvestmentsSearch,
    component: function Page() {
      const { tab, dividend } = list.useSearch();
      return <InvestmentsPage tab={tab ?? 'active'} dividend={dividend} />;
    },
  });
  const router = createRouter({ routeTree: root.addChildren([list]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}
const bodyOf = (calls: { url: string; init: RequestInit }[], part: string) => JSON.parse(String(calls.find((c) => c.url.includes(part))!.init.body));

describe('Dividendos esperados — lógica', () => {
  it('"Paga dividendos": meses y monto obligatorios; cuerpo del request; resumen; clave de la URL', () => {
    expect(validateDividendConfig({ pays: false, months: [], day: '15', perShare: '' })).toEqual({});
    expect(validateDividendConfig({ pays: true, months: [], day: '32', perShare: '0' })).toEqual({
      months: 'Elige al menos un mes de pago',
      day: 'Día del 1 al 31',
      perShare: 'Mayor a 0, hasta 6 decimales',
    });
    expect(dividendConfigBody({ pays: true, months: [9, 3], day: '15', perShare: '2.50' })).toEqual({ pays_dividends: true, dividend_months: [3, 9], dividend_day: 15, dividend_per_share: 2.5 });
    expect(dividendConfigBody({ pays: false, months: [3], day: '15', perShare: '1' })).toEqual({ pays_dividends: false });
    expect(dividendSummary({ pays_dividends: true, dividend_months: [12, 3, 6], dividend_day: 15, dividend_per_share: '2.5' }, (v) => `$${Number(v).toFixed(2)}`)).toBe('Paga en mar, jun y dic, día 15 · $2.50 por título');
    expect(EXPECTED_KEY.test(`${A}:${I}:2026-11`)).toBe(true);
    expect(parseInvestmentsSearch({ tab: 'brokers', dividend: `${A}:${I}:2026-11` })).toEqual({ tab: 'brokers', dividend: `${A}:${I}:2026-11` });
    expect(parseInvestmentsSearch({ tab: 'brokers', dividend: '<script>' })).toEqual({ tab: 'brokers' });
    expect(notificationTarget({ type: 'dividend_due', reference_id: `${A}:${I}:2026-11`, reference_type: 'broker_dividend' })).toEqual({
      to: '/investments',
      search: { tab: 'brokers', dividend: `${A}:${I}:2026-11` },
    });
  });
});

describe('Dividendos esperados — Inversiones → Bolsa', () => {
  it('por confirmar 37.50 (A) y 25.00 (B); confirmar con el neto real prellenado; omitir', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments?tab=brokers');
    const list = await screen.findByRole('list', { name: 'Dividendos por confirmar' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/WALMEX\* · Casa A.*15 títulos.*estimado \$37\.50/),
      expect.stringMatching(/WALMEX\* · Casa B.*10 títulos.*estimado \$25\.00/),
    ]);
    expect(within(screen.getByRole('list', { name: 'Próximos dividendos esperados' })).getByText(/15\/02\/2027/)).toBeTruthy();

    await user.click(within(items[0]!).getByRole('button', { name: 'Confirmar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirmar dividendo de WALMEX*' });
    const net = within(dialog).getByLabelText('Neto recibido') as HTMLInputElement;
    expect(net.value).toBe('37.50');
    await user.clear(net);
    await user.type(net, '33.75');
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar dividendo' }));
    await screen.findByText('Dividendo de WALMEX* registrado (33.75)');
    expect(bodyOf(calls, `/api/brokers/${A}/expected-dividends/confirm`)).toEqual({ instrument_id: I, month: '2026-11', net: 33.75, date: '2026-11-15' });

    await user.click(within(items[1]!).getByRole('button', { name: 'Omitir' }));
    const alert = await screen.findByRole('alertdialog', { name: '¿Omitir el dividendo de WALMEX*?' });
    await user.click(within(alert).getByRole('button', { name: 'Omitir' }));
    await screen.findByText('Dividendo de WALMEX* omitido');
    expect(bodyOf(calls, `/api/brokers/${B}/expected-dividends/skip`)).toEqual({ instrument_id: I, month: '2026-11' });
  });

  it('la alerta del panel abre directamente la confirmación', async () => {
    mount(`/investments?tab=brokers&dividend=${encodeURIComponent(`${B}:${I}:2026-11`)}`);
    const dialog = await screen.findByRole('dialog', { name: 'Confirmar dividendo de WALMEX*' });
    expect((within(dialog).getByLabelText('Neto recibido') as HTMLInputElement).value).toBe('25.00');
    expect(within(dialog).getByText(/Casa B · estimado \$25\.00/)).toBeTruthy();
  });

  it('editar emisora: "Paga dividendos" plegado; meses y monto obligatorios', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments?tab=brokers');
    await user.click(await screen.findByRole('button', { name: 'Editar WALMEX*' }));
    const dialog = await screen.findByRole('dialog', { name: 'Editar: WALMEX*' });
    expect(within(dialog).queryByRole('group', { name: 'Meses de pago' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: /Paga dividendos/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));
    expect(within(dialog).getByText('Elige al menos un mes de pago')).toBeTruthy();
    const months = within(dialog).getByRole('group', { name: 'Meses de pago' });
    await user.click(within(months).getByRole('button', { name: 'septiembre' }));
    await user.click(within(months).getByRole('button', { name: 'marzo' }));
    expect(within(months).getByRole('button', { name: 'marzo' }).getAttribute('aria-pressed')).toBe('true');
    await user.type(within(dialog).getByLabelText(/Monto estimado por título/), '2.5');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Emisora actualizada: WALMEX*');
    expect(bodyOf(calls, `/api/instruments/${I}`)).toEqual({ ticker: 'WALMEX*', name: null, type: 'stock', market: 'BMV', pays_dividends: true, dividend_months: [3, 9], dividend_day: 15, dividend_per_share: 2.5 });
  });
});
