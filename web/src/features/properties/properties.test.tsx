import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NetWorthHistoryResponse, PropertiesResponse, Property, PropertyDetailResponse, RentalContract } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { InvestmentsPage, parseInvestmentsSearch } from '@/features/investments/InvestmentsPage';
import { DebitExpenseForm } from '@/features/movements/forms';
import { NetWorthBlock } from '@/features/resumen/NetWorthBlock';
import { PropertyDetailPage, parsePropertySearch } from './PropertyDetailPage';
import { lastTwelveMonths, validateContractForm, validatePropertyForm, emptyPropertyForm, emptyContractForm } from './logic';

// Fase 10a-2 — inmuebles en la web: pestaña en Inversiones, detalle con capital
// (avalúo − hipoteca), avalúos en gráfica/tabla, contrato con depósito, rentabilidad
// del periodo, venta con confirmación (ganancia informativa, no ingreso), devolver
// el depósito en parte (lo retenido = "Rentas"), gasto ligado y patrimonio total.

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

const ACC = { id: 'a1', name: 'Nómina', archived: false };
const CONTRACT: RentalContract = {
  id: 'c1', property_id: 'p1', tenant: 'Ana', amount: '8000.00', payment_day: 5, account: ACC, start_date: '2026-01-01', end_date: '2026-12-31',
  status: 'active', ended_at: null, template_id: 't1', note: null,
  deposit: { amount: '8000.00', received_at: '2026-01-02', received: '8000.00', settled_at: null, returned: null, retained: null, held: '8000.00' },
};
const PROP: Property = {
  id: 'p1', name: 'Depa Centro', type: 'departamento', location: 'Centro', purchase_date: '2025-06-01', purchase_price: '1400000.00',
  purchase_outflow: null, purchase_account: null, status: 'active', sold_at: null, sale_price: null, sale_account: null, gain: null,
  current_value: '1500000.00', current_value_date: '2026-06-01', loans_outstanding: '900000.00', equity: '600000.00',
  active_contract: CONTRACT, deposits_held: '8000.00', has_history: true, note: null, created_at: '2025-06-01T00:00:00Z',
};
const LIST: PropertiesResponse = { items: [PROP], totals: { value: '1500000.00', loans_outstanding: '900000.00', equity: '600000.00', deposits_held: '8000.00', active_count: 1 } };
const DETAIL: PropertyDetailResponse = {
  property: PROP,
  valuations: [
    { id: 'v1', date: '2025-06-01', value: '1400000.00', source: 'appraisal', note: null, is_initial: true },
    { id: 'v2', date: '2026-06-01', value: '1500000.00', source: 'own_estimate', note: 'Comparables', is_initial: false },
  ],
  loans: [{ id: 'l1', name: 'Banco Hipoteca', status: 'active', outstanding: '900000.00' }],
  contracts: [CONTRACT],
  rents: [{ contract_id: 'c1', template_id: 't1', due_date: '2026-11-05', status: 'confirmada', amount: '8000.00', movement_date: '2026-11-05' }],
  expenses: [{ source: 'debit', id: 'e1', date: '2026-03-10', description: 'Predial', amount: '12000.00', category: 'HOGAR_SERVICIOS' }],
  profitability: { from: '2025-12-01', to: '2026-11-30', days: 365, rents: '96000.00', expenses: '12000.00', net: '84000.00', annual_yield: '5.60' },
};
const NW: NetWorthHistoryResponse = {
  current: { total: '659000.00', available: '50000.00', term: '10000.00', receivable: '2000.00', properties: '1500000.00', loans_received: '900000.00', cards: '3000.00', deposits_held: '0.00' },
  points: [
    { month: '2026-10', date: '2026-10-01', net_worth: null, live: false },
    { month: '2026-11', date: '2026-11-01', net_worth: '650000.00', live: false },
    { month: '2026-11', date: '2026-11-20', net_worth: '659000.00', live: true },
  ],
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function stubFetch(props: PropertiesResponse = LIST) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/properties') return Promise.resolve(json(props));
    if (url.startsWith('/api/properties/p1/sell')) return Promise.resolve(json({ ...DETAIL, property: { ...PROP, status: 'sold' } }));
    if (url.startsWith('/api/properties/p1')) return Promise.resolve(json(DETAIL));
    if (url.startsWith('/api/rental-contracts/c1/deposit/return')) return Promise.resolve(json(DETAIL));
    if (url === '/api/summary/net-worth') return Promise.resolve(json(NW));
    if (url.startsWith('/api/debit/accounts')) return Promise.resolve(json([{ id: 'a1', name: 'Nómina', is_sub_account: false, archived_at: null, total_balance: '50000.00' }]));
    if (url.startsWith('/api/debit/transactions')) return Promise.resolve(json({ id: 'x' }));
    return Promise.resolve(json([]));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  return calls;
}

function mount(path: string, element?: React.ReactNode) {
  const calls = stubFetch();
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
  const detail = createRoute({
    getParentRoute: () => root,
    path: '/investments/properties/$propertyId',
    validateSearch: parsePropertySearch,
    component: function Page() {
      return <PropertyDetailPage propertyId="p1" search={detail.useSearch()} />;
    },
  });
  const other = createRoute({ getParentRoute: () => root, path: '/other', component: () => <>{element}</> });
  const router = createRouter({ routeTree: root.addChildren([list, detail, other]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Inmuebles — lista (Inversiones → Inmuebles)', () => {
  it('pestaña en la URL, totales (valor, préstamos, capital, depósitos) y enlace al detalle', async () => {
    mount('/investments?tab=properties');
    const totals = (await screen.findByRole('heading', { name: 'Resumen de inmuebles' })).closest('section')!;
    expect(within(totals).getByText('$1,500,000.00')).toBeTruthy();
    expect(within(totals).getByText('$600,000.00')).toBeTruthy();
    expect(within(totals).getByText('Depósitos por devolver')).toBeTruthy();
    const items = screen.getByRole('list', { name: 'Activos (1)' });
    expect(within(items).getByRole('link', { name: 'Depa Centro' }).getAttribute('href')).toBe('/investments/properties/p1');
    expect(within(items).getByText(/Renta \$8,000.00 el día 5 · Ana/)).toBeTruthy();
    const tabs = screen.getByRole('navigation', { name: 'Estado de las inversiones' });
    expect(within(tabs).getByRole('link', { name: 'Inmuebles' }).getAttribute('aria-current')).toBe('page');
    expect(parseInvestmentsSearch({ tab: 'properties' })).toEqual({ tab: 'properties' });
    expect(parseInvestmentsSearch({ tab: 'x' })).toEqual({});
  });
});

describe('Inmuebles — detalle', () => {
  it('capital = avalúo 1 500 000 − hipoteca 900 000 = 600 000; rentabilidad 84 000 → 5.60 %; avalúos como tabla', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments/properties/p1?from=2025-12-01&to=2026-11-30');
    const overview = (await screen.findByRole('heading', { name: 'Valor y capital' })).closest('section')!;
    expect(within(overview).getByText('$600,000.00')).toBeTruthy();
    expect(within(overview).getByText('Valor vigente − saldo de los préstamos')).toBeTruthy();
    const prof = screen.getByRole('heading', { name: 'Rentabilidad' }).closest('section')!;
    expect(within(prof).getByText('+$84,000.00')).toBeTruthy();
    expect(within(prof).getByText('5.60 %')).toBeTruthy();
    expect(within(prof).getByText(/No incluye los intereses de la hipoteca/)).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/properties/p1?from=2025-12-01&to=2026-11-30')).toBe(true);
    const vals = screen.getByRole('heading', { name: 'Historial de avalúos' }).closest('section')!;
    expect(within(vals).getByRole('img', { name: /vigente \$1,500,000.00/ })).toBeTruthy();
    await user.click(within(vals).getByRole('button', { name: 'Ver como tabla' }));
    expect(within(vals).getByText('Estimación propia')).toBeTruthy();
    expect(within(vals).getByText('Avalúo · inicial')).toBeTruthy();
    const contract = screen.getByRole('heading', { name: 'Contrato y rentas' }).closest('section')!;
    expect(within(contract).getByText(/\$8,000.00 por devolver/)).toBeTruthy();
    expect(within(contract).getByText('Cobrada')).toBeTruthy();
    const exp = screen.getByRole('heading', { name: 'Gastos ligados' }).closest('section')!;
    expect(within(exp).getByText('Hogar y Servicios')).toBeTruthy();
  });

  it('marcar vendido: revisar → confirmar (ganancia informativa 300 000, no es ingreso; termina el contrato) → POST sell', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments/properties/p1');
    await user.click(await screen.findByRole('button', { name: 'Más acciones de Depa Centro' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Marcar vendido' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Precio de venta'), '1700000');
    await user.click(within(dialog).getByRole('combobox', { name: 'Cuenta destino' }));
    await user.click(await screen.findByRole('option', { name: /Nómina/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Revisar' }));
    expect(await within(dialog).findByText(/Ganancia informativa: \+\$300,000.00/)).toBeTruthy();
    expect(within(dialog).getByText(/\(no es ingreso\)/)).toBeTruthy();
    expect(within(dialog).getByText('Se termina el contrato con Ana.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Marcar vendido' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/properties/p1/sell')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/properties/p1/sell')!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ price: 1700000, account_id: 'a1' });
  });

  it('devolver el depósito en parte: lo retenido se anuncia como ingreso «Rentas» → POST return', async () => {
    const user = userEvent.setup();
    const calls = mount('/investments/properties/p1');
    await user.click(await screen.findByRole('button', { name: 'Devolver depósito' }));
    const dialog = await screen.findByRole('dialog');
    const returned = within(dialog).getByLabelText('Monto que devuelves');
    await user.clear(returned);
    await user.type(returned, '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Revisar' }));
    expect(await within(dialog).findByText(/Retenido: \$3,000.00 \(cuenta como ingreso «Rentas»\)/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/rental-contracts/c1/deposit/return')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/rental-contracts/c1/deposit/return')!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ returned: 5000, account_id: 'a1' });
  });
});

describe('Gasto ligado a un inmueble', () => {
  it('el selector "Inmueble" aparece con inmuebles activos y manda property_id', async () => {
    const user = userEvent.setup();
    const calls = mount('/other', <DebitExpenseForm defaultAccountId="a1" />);
    await user.type(await screen.findByLabelText('Monto'), '500');
    await user.type(screen.getByLabelText('Descripción'), 'Plomero');
    await user.click(await screen.findByRole('combobox', { name: 'Inmueble (opcional)' }));
    await user.click(await screen.findByRole('option', { name: 'Depa Centro' }));
    await user.click(screen.getByRole('button', { name: 'Registrar gasto' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/debit/transactions' && c.init.method === 'POST')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/debit/transactions')!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ type: 'expense', amount: 500, property_id: 'p1' });
  });
});

describe('Patrimonio total (Inicio)', () => {
  it('total, desglose de activos y pasivos y evolución con meses sin dato', async () => {
    const user = userEvent.setup();
    mount('/other', <NetWorthBlock />);
    const block = (await screen.findByRole('heading', { name: 'Patrimonio total' })).closest('section')!;
    expect(await within(block).findByText('$659,000.00')).toBeTruthy();
    expect(within(block).getByText('Inmuebles')).toBeTruthy();
    expect(within(block).getByText('−$900,000.00')).toBeTruthy();
    expect(within(block).getByText('Depósitos por devolver')).toBeTruthy();
    await user.click(within(block).getByRole('button', { name: 'Ver evolución' }));
    expect(within(block).getByText('Sin dato')).toBeTruthy();
    expect(within(block).getByText(/Hoy \(20\/11\/2026\)/)).toBeTruthy();
  });
});

describe('Inmuebles — validación', () => {
  it('alta y contrato como los DTO; periodo por omisión de 12 meses', () => {
    const e = validatePropertyForm({ ...emptyPropertyForm('2026-11-20'), record_outflow: true }, '2026-11-20', false);
    expect(Object.keys(e).sort()).toEqual(['name', 'outflow_account_id', 'outflow_amount', 'purchase_price', 'valuation']);
    const c = validateContractForm({ ...emptyContractForm('2026-11-20'), payment_day: '32' }, false);
    expect(Object.keys(c).sort()).toEqual(['account_id', 'amount', 'payment_day', 'tenant']);
    expect(lastTwelveMonths('2026-11-30')).toEqual({ from: '2025-12-01', to: '2026-11-30' });
  });
});
