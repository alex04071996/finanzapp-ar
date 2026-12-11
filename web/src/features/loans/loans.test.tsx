import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LoanDetail, LoanGiven, LoansGivenResponse, LoansResponse, SummaryResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { makeFormatters } from '@/lib/format';
import { kpiModel } from '@/features/resumen/KpiCards';
import { sourceText } from '@/features/recurring/labels';
import { LoansPage, parseLoansSearch } from './LoansPage';
import { CreditSimulator } from './CreditSimulator';
import { LoanDetailPage } from './LoanDetailPage';
import { collectedProgress, principalProgress, validateLoan, VAT_DEFAULT, type LoanFormState } from './logic';
import { validateCredit, emptyCredit } from './CreditFields';

// Fase 9-1/9-2 — préstamos en la web: lista y totales, pestañas, otorgados (cobros, cancelar),
// simulador de crédito,
// tabla con pagadas marcadas (texto, no solo color), abono con vista previa
// (dry_run) y el indicador aparte de la posición neta.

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

const row = (number: number, due: string, paid: boolean, payment = '1804.59', balance = '0.00') => ({
  number, due_date: due, payment, principal: '1500.00', interest: '260.00', vat: '44.59', balance, paid,
});
const LOAN: LoanDetail = {
  id: 'l1', kind: 'personal', lender: 'Banco Prueba', principal: '10000.00', annual_rate: '24.0000', term_payments: 6, frequency: 'monthly',
  vat_on_interest: true, first_payment_date: '2026-10-15', disbursement_date: '2026-09-15', account: { id: 'a1', name: 'Nómina', archived: false },
  register_disbursement: true, status: 'active', note: null, outstanding: '6818.34', paid_principal: '3181.66', paid_interest: '368.55', paid_vat: '58.97',
  payments_made: 2, payments_left: 4, current_payment: '1804.59', next_due: '2026-12-15', last_due: '2027-03-15', template_id: 't1', paid_off_at: null, created_at: '2026-09-20T00:00:00Z',
  schedule: [row(1, '2026-10-15', true), row(2, '2026-11-15', true), row(3, '2026-12-15', false), row(4, '2027-01-15', false), row(5, '2027-02-15', false), row(6, '2027-03-15', false, '1804.57')],
  payments: [{ id: 'p2', date: '2026-11-15', amount: '1804.59', principal: '1609.07', interest: '168.55', vat: '26.97', number: 2 }],
  prepayments: [],
  reconciliations: [],
};
const LIST: LoansResponse = {
  items: [LOAN, { ...LOAN, id: 'l2', lender: 'Tío', kind: 'informal', status: 'paid_off', paid_off_at: '2026-08-01T12:00:00Z', outstanding: '0.00' }],
  totals: { outstanding: '6818.34', payment_this_month: '1804.59', next_due: '2026-12-15' },
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
const GIVEN: LoanGiven = {
  id: 'g1', borrower: 'Primo Luis', principal: '5000.00', date: '2026-10-05', account: { id: 'a1', name: 'Nómina', archived: false }, note: null,
  status: 'active', collected: '1500.00', outstanding: '3500.00', written_off: null, collected_at: null, cancelled_at: null, created_at: '2026-10-05T00:00:00Z',
  collections: [{ id: 'c1', date: '2026-10-20', amount: '1500.00', account: { id: 'a1', name: 'Nómina', archived: false } }],
};
const GIVEN_LIST: LoansGivenResponse = {
  items: [GIVEN, { ...GIVEN, id: 'g2', borrower: 'Vecino', status: 'cancelled', outstanding: '0.00', collected: '800.00', written_off: '2200.00', cancelled_at: '2026-11-01T12:00:00Z', collections: [] }],
  totals: { receivable: '3500.00', active_count: 1 },
};

function mount(path: '/loans' | '/loans/l1' | '/loans?tab=given') {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/loans/l1/prepayments') {
      const b = JSON.parse(String(init.body)) as { dry_run?: boolean };
      return Promise.resolve(json(b.dry_run ? { schedule: [row(3, '2026-12-15', false), row(4, '2027-01-15', false, '603.00')], outstanding: '3818.34' } : LOAN));
    }
    if (url === '/api/loans/l1') return Promise.resolve(json(LOAN));
    if (url === '/api/loans/given') return Promise.resolve(json(GIVEN_LIST));
    if (url.startsWith('/api/loans/given/')) return Promise.resolve(json(GIVEN));
    if (url === '/api/debit/accounts?include_archived=false' || url.startsWith('/api/debit/accounts')) return Promise.resolve(json([{ id: 'a1', name: 'Nómina', is_sub_account: false, archived_at: null, total_balance: '50000.00' }]));
    if (url === '/api/loans') return Promise.resolve(json(LIST));
    return Promise.resolve(json([]));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({
    getParentRoute: () => root,
    path: '/loans',
    validateSearch: parseLoansSearch,
    component: function Page() {
      const { tab } = list.useSearch();
      return <LoansPage tab={tab === 'given' ? 'given' : 'received'} />;
    },
  });
  const detail = createRoute({ getParentRoute: () => root, path: '/loans/$loanId', component: () => <LoanDetailPage loanId="l1" /> });
  const recurring = createRoute({ getParentRoute: () => root, path: '/recurring', component: () => null });
  const router = createRouter({ routeTree: root.addChildren([list, detail, recurring]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Préstamos — lista', () => {
  it('totales, préstamo activo con avance, pestañas en la URL y liquidados plegados', async () => {
    mount('/loans');
    const totals = (await screen.findByRole('heading', { name: 'Resumen' })).closest('section')!;
    expect(within(totals).getByText('$6,818.34')).toBeTruthy();
    expect(within(totals).getByText('15/12/2026')).toBeTruthy();
    const active = screen.getByRole('list', { name: 'Préstamos activos' });
    expect(within(active).getByRole('link', { name: 'Banco Prueba' }).getAttribute('href')).toBe('/loans/l1');
    expect(within(active).getByRole('img', { name: /Capital pagado: 32 %/ })).toBeTruthy();
    expect(within(active).getByText(/2 de 6 pagos/)).toBeTruthy();
    const tabs = screen.getByRole('navigation', { name: 'Tipo de préstamo' });
    expect(within(tabs).getByRole('link', { name: 'Recibidos' }).getAttribute('aria-current')).toBe('page');
    expect(within(tabs).getByRole('link', { name: 'Otorgados' }).getAttribute('href')).toBe('/loans?tab=given');
    expect(within(screen.getByRole('list', { name: 'Préstamos liquidados' })).getByText('Tío')).toBeTruthy();
  });
});

describe('Préstamos — otorgados (Fase 9-2)', () => {
  it('por cobrar, avance, cobros y cerrados con el no recuperado', async () => {
    mount('/loans?tab=given');
    const active = await screen.findByRole('list', { name: 'Préstamos otorgados activos' });
    expect(within(active).getByText('Primo Luis')).toBeTruthy();
    expect(within(active).getByRole('img', { name: /Cobrado: 30 %/ })).toBeTruthy();
    expect(within(active).getByText(/Te deben \$3,500.00 de \$5,000.00/)).toBeTruthy();
    const totals = screen.getByRole('heading', { name: 'Resumen' }).closest('section')!;
    expect(within(totals).getByText('$3,500.00')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Préstamos otorgados cerrados' })).getByText(/no\s+recuperado/)).toBeTruthy();
  });

  it('registrar cobro (hasta lo pendiente) y marcar cobrado', async () => {
    const user = userEvent.setup();
    const calls = mount('/loans?tab=given');
    await user.click(await screen.findByRole('button', { name: 'Registrar cobro' }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Monto'), '4000');
    await user.click(within(dialog).getByRole('button', { name: 'Registrar cobro' }));
    expect(within(dialog).getByText(/Hasta lo pendiente/)).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Monto'));
    await user.type(within(dialog).getByLabelText('Monto'), '1000');
    await user.click(within(dialog).getByRole('button', { name: 'Registrar cobro' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/loans/given/g1/collections')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/loans/given/g1/collections')!.init.body));
    expect(body).toMatchObject({ amount: 1000, account_id: 'a1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Marcar cobrado' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('$3,500.00')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Marcar cobrado' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/loans/given/g1/collect')).toBe(true));
  });

  it('cancelar pide confirmación y muestra el no recuperado', async () => {
    const user = userEvent.setup();
    const calls = mount('/loans?tab=given');
    await user.click(await screen.findByRole('button', { name: 'Más acciones de Primo Luis' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cancelar préstamo' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Quedarán \$3,500.00 como no recuperado/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar préstamo' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/loans/given/g1/cancel')).toBe(true));
  });
});

describe('Simulador de crédito (Fase 9-2)', () => {
  it('valida el enganche contra el precio y manda la simulación al servidor', async () => {
    const user = userEvent.setup();
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      return Promise.resolve(json({
        price: '12000.00', down_payment: '2000.00', financed: '10000.00', payment: '1804.59', last_payment: '1804.57', payments: 6,
        first_due: '2027-01-15', last_due: '2027-06-15', total_interest: '713.38', total_vat: '114.14', total_paid: '12827.52', extra_cost: '827.52',
      }));
    }));
    setAccessToken('t');
    configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CreditSimulator price="12000.00" fmt={makeFormatters()} />
      </QueryClientProvider>,
    );
    await user.clear(screen.getByLabelText('Enganche'));
    await user.type(screen.getByLabelText('Enganche'), '12000');
    await user.type(screen.getByLabelText('Tasa anual (%)'), '24');
    await user.type(screen.getByLabelText('Número de pagos'), '6');
    await user.click(screen.getByRole('button', { name: 'Simular crédito' }));
    expect(screen.getByText('El enganche debe ser menor al precio')).toBeTruthy();
    expect(calls).toHaveLength(0);
    await user.clear(screen.getByLabelText('Enganche'));
    await user.type(screen.getByLabelText('Enganche'), '2000');
    await user.click(screen.getByRole('button', { name: 'Simular crédito' }));
    expect(await screen.findByText('$12,827.52')).toBeTruthy();
    expect(calls[0]).toEqual({ url: '/api/loans/simulate', body: { price: 12000, down_payment: 2000, annual_rate: 24, term_payments: 6, frequency: 'monthly', vat_on_interest: true } });
    expect(screen.getByText('$827.52')).toBeTruthy();
  });

  it('IVA por omisión según el tipo; validación', () => {
    expect([emptyCredit('auto').vat, emptyCredit('mortgage').vat]).toEqual([true, false]);
    expect(validateCredit({ ...emptyCredit(), rate: '24', term: '0' }, 1000).errors.term).toBeTruthy();
    expect(validateCredit({ ...emptyCredit(), down: '100', rate: '24', term: '12' }, 1000).input).toEqual({ down_payment: 100, annual_rate: 24, term_payments: 12, frequency: 'monthly', vat_on_interest: true });
    expect(collectedProgress({ principal: '5000.00', collected: '1500.00' })).toBe(30);
  });
});

describe('Préstamos — detalle', () => {
  it('tabla: las pagadas llevan "Pagado" (no solo color); desglose de pagos', async () => {
    mount('/loans/l1');
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => within(r).queryByText('Pagado') !== null)).toEqual([true, true, false, false, false, false]);
    expect(rows[0]!.className).toContain('text-muted-foreground');
    expect(screen.getByText(/capital \$1,609.07 · interés \$168.55 · IVA \$26.97/)).toBeTruthy();
  });

  it('abono: vista previa con dry_run y luego el registro sin dry_run', async () => {
    const user = userEvent.setup();
    const calls = mount('/loans/l1');
    await user.click(await screen.findByRole('button', { name: 'Abono a capital' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Monto'), '3000');
    await user.click(within(dialog).getByText('Reducir cuota (mismo plazo)'));
    const result = await within(dialog).findByRole('region', { name: 'Resultado del abono' });
    await waitFor(() => expect(within(result).getByText('$3,818.34')).toBeTruthy());
    const dry = calls.filter((c) => c.url === '/api/loans/l1/prepayments').map((c) => JSON.parse(String(c.init.body)));
    expect(dry.at(-1)).toMatchObject({ amount: 3000, mode: 'reduce_payment', dry_run: true });
    await user.click(within(dialog).getByRole('button', { name: 'Registrar abono' }));
    await waitFor(() => {
      const posts = calls.filter((c) => c.url === '/api/loans/l1/prepayments').map((c) => JSON.parse(String(c.init.body)) as Record<string, unknown>);
      expect(posts.some((b) => b.dry_run === undefined && b.amount === 3000)).toBe(true);
    });
  });

  it('abono mayor al saldo: error en el campo, sin enviar', async () => {
    const user = userEvent.setup();
    const calls = mount('/loans/l1');
    await user.click(await screen.findByRole('button', { name: 'Abono a capital' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Monto'), '9000');
    await user.click(within(dialog).getByRole('button', { name: 'Registrar abono' }));
    expect(within(dialog).getByText(/Hasta el saldo pendiente/)).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/loans/l1/prepayments')).toBe(false);
  });
});

describe('Préstamos — reglas de la UI', () => {
  const base: LoanFormState = {
    kind: 'personal', lender: 'X', principal: '10000', annual_rate: '24', term_payments: '12', frequency: 'monthly', vat_on_interest: true,
    disbursement_date: '2026-11-01', first_payment_date: '2026-12-01', account_id: 'a1', register_disbursement: true, note: '',
  };
  it('validación del alta e IVA por omisión según el tipo', () => {
    expect(validateLoan(base)).toEqual({});
    expect(validateLoan({ ...base, first_payment_date: '2026-10-01' }).first_payment_date).toBe('No puede ser antes del desembolso');
    expect(validateLoan({ ...base, term_payments: '0', annual_rate: 'x' })).toMatchObject({ term_payments: expect.any(String), annual_rate: expect.any(String) });
    expect([VAT_DEFAULT.personal, VAT_DEFAULT.mortgage, VAT_DEFAULT.informal]).toEqual([true, false, false]);
    expect(principalProgress({ principal: '10000.00', outstanding: '12000.00' })).toBe(0);
  });

  it('la liquidez neta no incluye préstamos: el indicador va aparte', () => {
    const s = { net_position: '50000.00', loans: { received_outstanding: '6818.34', receivable: '0.00' }, debit: { total_all_accounts: '50000.00', total_cash: '50000.00', total_investment: '0.00' }, credit: { deuda_total_credito: '0.00', deuda_a_pagar: '0.00' }, gastos_debito_mes: '0', gastos_debito_mes_anterior: '0', month_start: null, snapshot_date: '2026-11-27' } as unknown as SummaryResponse;
    const net = kpiModel(s, undefined, makeFormatters()).find((k) => k.label === 'Liquidez neta')!;
    expect(net.value).toBe(50000);
    expect(net.subtext).toBe('Débito $50,000.00 − tarjetas $0.00 · Préstamos: $6,818.34 pendientes');
    const both = { ...s, loans: { received_outstanding: '0.00', receivable: '3500.00' } } as SummaryResponse;
    expect(kpiModel(both, undefined, makeFormatters()).find((k) => k.label === 'Liquidez neta')!.subtext).toBe('Débito $50,000.00 − tarjetas $0.00 · Por cobrar: $3,500.00');
  });

  it('recurrentes: el pago de préstamo muestra cuenta y acreedor', () => {
    expect(sourceText({ kind: 'loan_payment', account: { id: 'a', name: 'Nómina', archived: false }, to_account: null, card: null, loan: { id: 'l1', name: 'Banco Prueba', archived: false } })).toBe('Nómina · préstamo: Banco Prueba');
  });
});
