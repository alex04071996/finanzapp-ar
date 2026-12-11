import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SummaryResponse, TermEstimate, TermInvestment, TermInvestmentsResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { makeFormatters } from '@/lib/format';
import { kpiModel } from '@/features/resumen/KpiCards';
import { InvestmentsPage, parseInvestmentsSearch } from './InvestmentsPage';
import { InvestmentDetailPage } from './InvestmentDetailPage';

// Fase 10a-1 — inversiones a plazo en la web: activas (vencida resaltada con
// ícono y texto), históricas con resultado (flecha + signo + texto), detalle con
// ISR por ejercicio, registrar vencimiento con confirmación (pérdida sin gasto) y
// la posición neta con disponible + a plazo.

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

const EST: TermEstimate = {
  days_total: 28, days_elapsed: 14, gross_interest: '777.78', isr: '62.41',
  isr_segments: [
    { year: 2026, days: 17, rate: '0.9000', amount: '41.92', assumed: false },
    { year: 2027, days: 11, rate: '0.6800', amount: '20.49', assumed: false },
  ],
  net_interest: '715.37', expected_total: '100715.37', accrued_gross: '388.89', accrued_isr: '34.52', accrued_net: '354.37',
};
const ACC = { id: 'a1', name: 'Nómina', archived: false };
const INV: TermInvestment = {
  id: 'i1', institution: 'Banco Plazo', name: 'Pagaré 28', type: 'AL_VENCIMIENTO', amount: '100000.00', titles: null, face_value: null,
  annual_rate: '10.0000', day_basis: 360, start_date: '2026-12-15', maturity_date: '2027-01-12', days_to_maturity: 14, source_account: ACC,
  outflow_recorded: true, status: 'active', overdue: false, isr_rates_applied: [], estimate: EST, closed_at: null, received_amount: null,
  payout_account: null, result: null, renewed_from_id: null, renewed_to_id: null, has_movements: true, note: null, created_at: '2026-12-15T00:00:00Z',
};
const OVERDUE: TermInvestment = { ...INV, id: 'i2', institution: 'Cetesdirecto', name: null, type: 'DESCUENTO', titles: 1000, face_value: '10.0000', amount: '9945.85', start_date: '2026-10-22', maturity_date: '2026-11-19', days_to_maturity: -1, overdue: true };
const CLOSED: TermInvestment = { ...INV, id: 'i3', institution: 'SOFIPO', name: null, status: 'withdrawn', closed_at: '2026-11-10', received_amount: '19800.00', amount: '20000.00', result: '-200.00', payout_account: ACC };
const LIST: TermInvestmentsResponse = { items: [OVERDUE, INV, CLOSED], totals: { term: '109945.85', accrued_net_estimate: '400.00', active_count: 2, overdue_count: 1 } };

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function mount(path: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/investments?status=all') return Promise.resolve(json(LIST));
    if (url === '/api/investments/i1') return Promise.resolve(json(INV));
    if (url.endsWith('/settle')) return Promise.resolve(json({ ...OVERDUE, status: 'matured' }));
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
      return <InvestmentsPage tab={tab === 'closed' ? 'closed' : 'active'} />;
    },
  });
  const detail = createRoute({ getParentRoute: () => root, path: '/investments/$investmentId', component: () => <InvestmentDetailPage investmentId="i1" /> });
  const router = createRouter({ routeTree: root.addChildren([list, detail]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Inversiones — lista', () => {
  it('totales, activas por vencimiento con la vencida resaltada (ícono + texto) y pestañas en la URL', async () => {
    mount('/investments');
    const totals = (await screen.findByRole('heading', { name: 'Resumen' })).closest('section')!;
    expect(within(totals).getByText('$109,945.85')).toBeTruthy();
    expect(within(totals).getByText('Vencidas por registrar')).toBeTruthy();
    const active = screen.getByRole('list', { name: 'Inversiones activas' });
    expect(within(active).getByText(/Venció el/)).toBeTruthy();
    expect(within(active).getByText(/registra lo que llegó/)).toBeTruthy();
    expect(within(active).getByRole('link', { name: 'Banco Plazo · Pagaré 28' }).getAttribute('href')).toBe('/investments/i1');
    expect(within(active).getAllByRole('img', { name: 'Plazo transcurrido: 50 %' })).toHaveLength(2);
    expect(within(active).getAllByRole('button', { name: 'Registrar vencimiento' })).toHaveLength(1);
    const tabs = screen.getByRole('navigation', { name: 'Estado de las inversiones' });
    expect(within(tabs).getByRole('link', { name: 'Históricas' }).getAttribute('href')).toBe('/investments?tab=closed');
  });

  it('históricas: resultado con flecha, signo y texto', async () => {
    mount('/investments?tab=closed');
    const closed = await screen.findByRole('list', { name: 'Inversiones cerradas' });
    expect(within(closed).getByText(/Retirada el 10\/11\/2026/)).toBeTruthy();
    expect(within(closed).getByText('Pérdida')).toBeTruthy();
    expect(within(closed).getByText('−$200.00')).toBeTruthy();
  });

  it('registrar vencimiento: revisar → confirmar (muestra capital y pérdida; no es gasto) → POST settle', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments');
    await user.click(await screen.findByRole('button', { name: 'Registrar vencimiento' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText('Monto recibido');
    await user.clear(amount);
    await user.type(amount, '9900');
    await user.click(within(dialog).getByRole('button', { name: 'Revisar' }));
    expect(await within(dialog).findByText(/Pérdida: −\$45.85/)).toBeTruthy();
    expect(within(dialog).getByText(/no cuenta como gasto/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/investments/i2/settle')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/investments/i2/settle')!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ kind: 'maturity', date: '2026-11-19', received_amount: 9900, payout_account_id: 'a1' });
  });
});

describe('Inversiones — detalle', () => {
  it('ISR por ejercicio (17 días al 0.90 % + 11 al 0.68 %) y devengado a hoy', async () => {
    mount('/investments/i1');
    expect(await screen.findByText('ISR 2026: 17 días al 0.90 %')).toBeTruthy();
    expect(screen.getByText('ISR 2027: 11 días al 0.68 %')).toBeTruthy();
    expect(screen.getByText('$715.37')).toBeTruthy();
    expect(screen.getByText('Devengado a hoy (14 de 28 días)')).toBeTruthy();
  });
});

describe('Resumen — liquidez neta (Fase 10b: sin a plazo)', () => {
  it('desglose: débito + ahorro con rendimiento − tarjetas; sin ahorro con rendimiento, solo débito − tarjetas', () => {
    const fmt = makeFormatters();
    const s = { net_position: '900.00', liquidity: { available: '1000.00', term: '600.00', term_accrued_estimate: '5.00', non_financial: '0.00', net: '900.00' }, debit: { total_all_accounts: '1000.00', total_cash: '400.00', total_investment: '600.00' }, credit: { deuda_total_credito: '100.00', deuda_a_pagar: '0.00' }, month_start: null, snapshot_date: '2026-11-20', gastos_debito_mes: '0', gastos_debito_mes_anterior: '0' } as unknown as SummaryResponse;
    const net = kpiModel(s, undefined, fmt).find((k) => k.label === 'Liquidez neta')!;
    expect(net.value).toBe(900); // el a plazo ya no suma
    expect(net.subtext).toBe('Débito $400.00 + ahorro con rendimiento $600.00 − tarjetas $100.00');
    const cashOnly = kpiModel({ ...s, debit: { ...s.debit, total_investment: '0.00' } } as SummaryResponse, undefined, fmt).find((k) => k.label === 'Liquidez neta')!;
    expect(cashOnly.subtext).toBe('Débito $400.00 − tarjetas $100.00');
  });
});
