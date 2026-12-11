import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrokerDetailResponse, BrokersResponse, BrokerSummary, NetWorthBreakdown, PositionDto } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { makeFormatters } from '@/lib/format';
import { InvestmentsPage, parseInvestmentsSearch } from '@/features/investments/InvestmentsPage';
import { Breakdown } from '@/features/resumen/NetWorthBlock';
import { BrokerDetailPage } from './BrokerDetailPage';
import { lastUsedBroker, makeQtyFormatters, proposedYield, tradeBody, tradeEstimate, validateTrade, type TradeFormState } from './logic';

// Fase 10b — bolsa en la web: casos calculados a mano (costo 1 002.90 / 1 203.48, neto
// 647.74, división del retiro 300 + 700 y 200 con 100 pendientes), la pestaña "Bolsa"
// con posiciones (sin precio = costo, marcado), el retiro con la división propuesta
// (solo se baja) y el patrimonio total con la fecha del precio.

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

const WALMEX = { id: 'i1', ticker: 'WALMEX*', name: 'Hiper Norte de México', type: 'stock' as const, market: 'BMV' as const };
const FUNO = { id: 'i2', ticker: 'FUNO11', name: null, type: 'fibra' as const, market: 'BMV' as const };
const BROKER: BrokerSummary = {
  id: 'b1', name: 'Casa A', archived: false, note: null, cash: '2741.36', positions_value: '1975.00', total: '4716.36', dividends_pending: '300.00',
  realized_gain: '96.14', unrealized_gain: '220.21', last_trade: { date: '2026-11-04', commission: '1.95', vat: '0.312' }, last_used_at: '2026-11-04T18:00:00.000Z', has_history: true,
};
const POS: PositionDto[] = [
  { broker_id: 'b1', instrument: WALMEX, titles: '15', avg_cost: '110.319', cost_basis: '1654.79', last_price: { id: 'pr1', instrument_id: 'i1', date: '2026-11-27', price: '125', source: 'manual' }, priced: true, market_value: '1875.00', unrealized_gain: '220.21', realized_gain: '96.14' },
  { broker_id: 'b1', instrument: FUNO, titles: '2', avg_cost: '50', cost_basis: '100.00', last_price: null, priced: false, market_value: '100.00', unrealized_gain: null, realized_gain: '0.00' },
];
const LIST: BrokersResponse = {
  items: [BROKER],
  positions: POS,
  instruments: [
    { ...WALMEX, last_price: POS[0]!.last_price, has_history: true },
    { ...FUNO, last_price: null, has_history: true },
  ],
  totals: { cash: '2741.36', positions_value: '1975.00', total: '4716.36', dividends_pending: '300.00', realized_gain: '96.14', unrealized_gain: '220.21', oldest_price_date: '2026-11-27', unpriced_count: 1 },
  provider: { id: 'manual', active: false, last_run: null },
};
const DETAIL: BrokerDetailResponse = {
  broker: BROKER,
  positions: POS,
  trades: [
    { id: 't3', broker_id: 'b1', instrument: WALMEX, side: 'sell', date: '2026-11-04', titles: '5', price: '130', commission: '1.95', vat: '0.312', opening: false, total: '647.74', realized_gain: '96.14', note: null, created_at: '' },
    { id: 't1', broker_id: 'b1', instrument: WALMEX, side: 'buy', date: '2026-11-02', titles: '10', price: '100', commission: '2.5', vat: '0.4', opening: false, total: '1002.90', realized_gain: null, note: null, created_at: '' },
  ],
  dividends: [{ id: 'd1', broker_id: 'b1', instrument: WALMEX, date: '2026-11-04', gross: '333.33', withheld: '33.33', net: '300.00', note: null, created_at: '' }],
  cash_movements: [{ id: 'm1', broker_id: 'b1', kind: 'deposit', date: '2026-11-01', amount: '5000.00', yield_part: '0.00', capital_part: '5000.00', account: { id: 'a1', name: 'Nómina', archived: false }, operation_id: 'op', note: null, created_at: '' }],
  prices: [POS[0]!.last_price!],
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function mount(path: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/brokers') return Promise.resolve(json(LIST));
    if (url === '/api/brokers/b1/withdraw') return Promise.resolve(json({ message: 'Retiro registrado', broker: BROKER }));
    if (url === '/api/brokers/b1') return Promise.resolve(json(DETAIL));
    if (url.startsWith('/api/debit/accounts')) return Promise.resolve(json([{ id: 'a1', name: 'Nómina', is_sub_account: false, archived_at: null, total_balance: '50000.00' }]));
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
      const { tab } = list.useSearch();
      return <InvestmentsPage tab={tab ?? 'active'} />;
    },
  });
  const detail = createRoute({ getParentRoute: () => root, path: '/investments/brokers/$brokerId', component: () => <BrokerDetailPage brokerId="b1" /> });
  const router = createRouter({ routeTree: root.addChildren([list, detail]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Bolsa — lógica (casos calculados a mano)', () => {
  it('costo y neto estimados; división propuesta del retiro', () => {
    expect(tradeEstimate('buy', 10, 100, 2.5, 0.4)).toBe(1002.9);
    expect(tradeEstimate('buy', 10, 120, 3, 0.48)).toBe(1203.48);
    expect(tradeEstimate('sell', 5, 130, 1.95, 0.312)).toBe(647.74);
    expect(proposedYield(1000, 300)).toBe(300); // + 700 de capital
    expect(proposedYield(200, 300)).toBe(200); // quedan 100
    expect(proposedYield(500, -1)).toBe(0);
  });

  it('formulario de compra: validación, clave normalizada y "ya la tenía"', () => {
    const s: TradeFormState = { broker_id: 'b1', side: 'buy', instrument_id: '', ticker: 'walmex *', instrument_type: 'stock', market: 'BMV', date: '2026-11-02', titles: '10', price: '100', commission: '2.50', vat: '0.40', opening: true, note: '' };
    expect(validateTrade(s, '2026-11-30')).toEqual({});
    expect(tradeBody(s)).toEqual({ instrument: { ticker: 'WALMEX*', type: 'stock', market: 'BMV' }, side: 'buy', date: '2026-11-02', titles: 10, price: 100, commission: 2.5, vat: 0.4, opening: true, note: null });
    expect(validateTrade({ ...s, titles: '0', price: '1.1234567', vat: '0.12345', date: '2026-12-01' }, '2026-11-30')).toMatchObject({ titles: expect.any(String), price: expect.any(String), vat: expect.any(String), date: expect.any(String) });
    expect(tradeBody({ ...s, side: 'sell', instrument_id: 'i1' })).not.toHaveProperty('opening');
    expect(lastUsedBroker([{ ...BROKER, id: 'old', last_used_at: '2026-01-01T00:00:00Z' }, BROKER])?.id).toBe('b1');
    const q = makeQtyFormatters();
    expect(q.price('110.319')).toBe('$110.319');
    expect(q.qty('0.5')).toBe('0.5');
  });
});

describe('Bolsa — Inversiones → Bolsa', () => {
  it('totales, casas de bolsa y posiciones (precio con fecha; sin precio = costo, marcado)', async () => {
    mount('/investments?tab=brokers');
    const totals = (await screen.findByRole('heading', { name: 'Resumen de la bolsa' })).closest('section')!;
    expect(within(totals).getByText('$2,741.36')).toBeTruthy();
    expect(within(totals).getByText(/Precios al 27\/11\/2026/)).toBeTruthy();
    expect(within(totals).getByText(/Una posición sin precio va al costo/)).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Casas de bolsa' });
    expect(within(list).getByRole('link', { name: 'Casa A' }).getAttribute('href')).toBe('/investments/brokers/b1');
    expect(within(list).getByText(/Dividendos pendientes de retirar: \$300.00/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Posiciones por casa de bolsa e instrumento' });
    expect(within(table).getByText('$110.319')).toBeTruthy();
    expect(within(table).getByText('$125.00 al 27/11/2026 (Manual)')).toBeTruthy();
    expect(within(table).getByText('Sin precio: al costo')).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Estado de las inversiones' })).getByRole('link', { name: 'Bolsa' }).getAttribute('aria-current')).toBe('page');
    expect(parseInvestmentsSearch({ tab: 'brokers' })).toEqual({ tab: 'brokers' });
  });

  it('retirar: propone mín(retiro, dividendos pendientes) como "Rendimientos"; solo se puede bajar', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments?tab=brokers');
    await user.click(await screen.findByRole('button', { name: 'Retirar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Retirar de Casa A' });
    await user.type(within(dialog).getByLabelText('Monto'), '1000');
    const yieldInput = within(dialog).getByLabelText('Parte «Rendimientos» (ingreso)') as HTMLInputElement;
    expect(yieldInput.value).toBe('300.00');
    expect(within(dialog).getByText('Capital (traspaso, no es ingreso): $700.00')).toBeTruthy();
    await user.clear(yieldInput);
    await user.type(yieldInput, '301');
    await user.click(within(dialog).getByRole('combobox', { name: 'Cuenta de destino' }));
    await user.click(await screen.findByRole('option', { name: /Nómina/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Retirar' }));
    expect(within(dialog).getByText('Máximo $300.00 (solo se puede bajar)')).toBeTruthy();
    await user.clear(yieldInput);
    await user.type(yieldInput, '100');
    await user.click(within(dialog).getByRole('button', { name: 'Retirar' }));
    await screen.findByText('Retiro registrado');
    const post = calls.find((c) => c.url === '/api/brokers/b1/withdraw')!;
    expect(JSON.parse(String(post.init.body))).toMatchObject({ account_id: 'a1', amount: 1000, yield_part: 100 });
  });
});

describe('Bolsa — detalle de la casa de bolsa', () => {
  it('operaciones con ganancia realizada, dividendos y movimientos de efectivo', async () => {
    mount('/investments/brokers/b1');
    expect(await screen.findByRole('heading', { name: 'Casa A' })).toBeTruthy();
    const trades = screen.getByRole('table', { name: 'Compras y ventas' });
    expect(within(trades).getByText('Venta WALMEX*')).toBeTruthy();
    expect(within(trades).getByText('$647.74')).toBeTruthy();
    expect(within(trades).getByText('+$96.14')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Dividendos abonados' })).getByText('$300.00')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Depósitos y retiros' })).getByText('Nómina')).toBeTruthy();
    expect(screen.getByText(/solo cuando lo retiras al banco/)).toBeTruthy();
  });
});

describe('Patrimonio total con la bolsa', () => {
  it('liquidez neta + a plazo + casas de bolsa + acciones (fecha del precio, al costo) …; servidor viejo: disponible y tarjetas', () => {
    const b: NetWorthBreakdown = {
      total: '57716.36', available: '55000.00', term: '0.00', receivable: '0.00', properties: '0.00', loans_received: '0.00', cards: '2000.00', deposits_held: '0.00',
      liquidity_net: '53000.00', broker_cash: '2741.36', stocks: '1975.00', stocks_price_date: '2026-11-27', stocks_unpriced: 1,
    };
    const fmt = makeFormatters();
    const { container, unmount } = render(<Breakdown b={b} fmt={fmt} />);
    expect(container.textContent).toContain('Liquidez neta$53,000.00');
    expect(container.textContent).toContain('Efectivo en casas de bolsa$2,741.36');
    expect(container.textContent).toContain('Acciones (precio al 27/11/2026) · 1 al costo$1,975.00');
    expect(container.textContent).not.toContain('Tarjetas');
    unmount();
    const old = render(<Breakdown b={{ ...b, liquidity_net: undefined }} fmt={fmt} />);
    expect(old.container.textContent).toContain('Tarjetas−$2,000.00');
    expect(old.container.textContent).toContain('Disponible$55,000.00');
  });
});
