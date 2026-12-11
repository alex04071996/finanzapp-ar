import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobDetail, MovementDto, UnreadNotificationsResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { JobDetailPage } from '@/features/income/JobDetailPage';
import { refundBadge, refundPreview, validateRefund } from '@/features/income/logic';
import { AlertsPanelContent } from '@/components/layout/AlertsButton';
import { MovementDetailSheet } from './MovementDetailSheet';
import { reversalLabel } from './display';

// Fase 12-1 — en la web: anular un pago de tarjeta (operación inversa, la original queda
// marcada), el motivo cuando no se puede, devolución parcial de una venta cobrada (300 de 800
// → 500 de ingreso) y el historial de alertas leídas.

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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function withRouter(node: () => ReactNode, path = '/') {
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: '/', component: () => <>{node()}</> });
  const job = createRoute({ getParentRoute: () => root, path: '/income/$jobId', component: () => <>{node()}</> });
  const router = createRouter({ routeTree: root.addChildren([page, job]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

const PAYMENT: MovementDto = {
  id: 'm1', operation_id: 'op1', source: 'debit', kind: 'card_payment', flow: 'out', date: '2026-12-02', created_at: '2026-12-02T15:00:00Z',
  description: 'Pago tarjeta: Oro', account: { id: 'a1', name: 'Nómina', type: 'debit_account', archived: false }, counterpart: null,
  amount: '3000.00', signed_amount: null, category: null, categorizable: false, installment: null, cycle_id: null, legs: [], cashback: null,
  editable: false, lock_reason: 'Solo se pueden modificar depósitos y gastos', paid_card: { id: 'k1', name: 'Oro' }, recurring: null,
  reversal: null, reversible: true, reversal_block: null,
};

describe('anular un pago de tarjeta o un traspaso (Fase 12-1)', () => {
  it('etiquetas: la original queda "Anulada"; la inversa es la "Anulación"', () => {
    expect(reversalLabel(PAYMENT)).toBeNull();
    expect(reversalLabel({ ...PAYMENT, reversal: { role: 'reversed', operation_id: 'op2', date: '2026-12-02' } })).toBe('Anulada');
    expect(reversalLabel({ ...PAYMENT, flow: 'in', reversal: { role: 'reversal', operation_id: 'op1', date: '2026-12-02' } })).toBe('Anulación');
  });

  it('confirmar → POST …/debit/m1/reverse; avisa "Pago anulado"', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return Promise.resolve(json({ kind: 'card_payment', original_operation_id: 'op1', reversal_operation_id: 'op2', date: '2026-12-02', amount: '3000.00', card: null }));
    }));
    const onDone = vi.fn();
    withRouter(() => <MovementDetailSheet movement={PAYMENT} onClose={() => {}} onDone={onDone} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Anular pago' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/regresa a Nómina y la deuda de Oro vuelve a como estaba/);
    expect(screen.queryByText(/No se puede editar ni eliminar/)).toBeNull(); // se anula, no se edita
    await user.click(within(dialog).getByRole('button', { name: 'Anular pago' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Pago anulado'));
    expect(calls.find((c) => c.url === '/api/movements/debit/m1/reverse')?.init.method).toBe('POST');
  });

  it('sin anular: el motivo (ciclo cerrado); ya anulado: cuándo, sin botón', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({}))));
    withRouter(() => (
      <MovementDetailSheet movement={{ ...PAYMENT, reversible: false, reversal_block: 'El pago pertenece a un ciclo ya cerrado: corrige la deuda con «Conciliar con el banco»' }} onClose={() => {}} onDone={() => {}} />
    ));
    expect(await screen.findByText(/No se puede anular: El pago pertenece a un ciclo ya cerrado/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Anular pago' })).toBeNull();
    cleanup();
    withRouter(() => <MovementDetailSheet movement={{ ...PAYMENT, reversible: false, reversal: { role: 'reversed', operation_id: 'op2', date: '2026-12-02' } }} onClose={() => {}} onDone={() => {}} />);
    expect(await screen.findByText(/Anulado el 02\/12\/2026 con una operación inversa/)).toBeTruthy();
  });
});

const SALE: JobDetail = {
  id: 'j9', client: null, description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', agreed_amount: '800.00', invoiced: false,
  income_category: 'VENTA', date: '2026-11-12', status: 'collected', note: null, covered: '800.00', receivable: '0.00', written_off: null,
  received: '800.00', income: '800.00', vat_payable: '0.00', costs: '0.00', net_profit: '800.00', payments_count: 1, next_expected: null,
  expected_payments: [{ id: 'e1', due_date: '2026-11-12', amount: '800.00', remaining: '0.00', overdue: false }],
  collected_at: '2026-11-12T18:00:00Z', cancelled_at: null, created_at: '2026-11-12T18:00:00Z',
  refunded: '0.00', refund_state: 'none', refundable: '800.00', refunds: [],
  payments: [{ id: 'p1', date: '2026-11-12', account: { id: 'a1', name: 'Nómina', archived: false }, net_amount: '800.00', covered: '800.00', vat_payable: '0.00', income: '800.00', description: 'Venta: Audífonos', breakdown: null, created_at: '2026-11-12T18:00:00Z' }],
  cost_items: [],
};
const REFUNDED: JobDetail = {
  ...SALE, refunded: '300.00', refund_state: 'partial', refundable: '500.00', income: '500.00', net_profit: '500.00',
  refunds: [{ id: 'r1', date: '2026-12-01', account: { id: 'a1', name: 'Nómina', archived: false }, amount: '300.00', income: '300.00', vat_info: '0.00', note: 'Llegó dañado', deletable: true, created_at: '2026-12-01T18:00:00Z' }],
};

describe('devolución de una venta cobrada (Fase 12-1)', () => {
  it('validación, vista previa (con factura: proporcional + IVA como dato) y etiqueta', () => {
    const base = { amount: '300', date: '2026-12-01', accountId: 'a1', note: '' };
    expect(validateRefund(base, '2026-12-02', '800.00', '2026-11-12')).toEqual({});
    expect(validateRefund({ ...base, amount: '800.01' }, '2026-12-02', '800.00', '2026-11-12').amount).toMatch(/queda por devolver/);
    expect(validateRefund({ ...base, date: '2026-11-01' }, '2026-12-02', '800.00', '2026-11-12').date).toMatch(/fecha del trabajo/);
    expect(refundPreview(SALE, '300')).toEqual({ income: '300.00', vat: '0.00' });
    expect(refundPreview({ invoiced: true, received: '1160.00', income: '1000.00', refunds: [] }, '580')).toEqual({ income: '500.00', vat: '80.00' });
    expect([refundBadge(SALE), refundBadge(REFUNDED), refundBadge({ kind: 'item', refund_state: 'full' })]).toEqual([null, 'Devolución parcial', 'Devuelta']);
  });

  it('registrar 300 de 800 → POST …/refunds; el detalle muestra 500 de ingreso, la devolución y ya no deja borrar el cobro', async () => {
    let job = SALE;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      if (url === '/api/jobs/j9/refunds') {
        job = REFUNDED;
        return Promise.resolve(json(REFUNDED));
      }
      if (url.startsWith('/api/jobs/')) return Promise.resolve(json(job));
      if (url.startsWith('/api/debit/accounts')) return Promise.resolve(json([{ id: 'a1', name: 'Nómina', is_sub_account: false, archived_at: null, total_balance: '5000.00' }]));
      return Promise.resolve(json([]));
    }));
    withRouter(() => <JobDetailPage jobId="j9" />, '/income/j9');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Registrar devolución' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText('Monto devuelto');
    await user.clear(amount);
    await user.type(amount, '300');
    expect(within(dialog).getByText(/Resta del ingreso \$300\.00/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Nota (opcional)'), 'Llegó dañado');
    await user.click(within(dialog).getByRole('button', { name: 'Registrar devolución' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/j9/refunds')).toBe(true));
    const sent = JSON.parse(String(calls.find((c) => c.url === '/api/jobs/j9/refunds')!.init.body));
    expect(sent).toEqual({ account_id: 'a1', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), amount: 300, note: 'Llegó dañado' });
    const refunds = await screen.findByRole('list', { name: 'Devoluciones' });
    expect(refunds.textContent).toMatch(/\$300\.00 de Nómina/);
    expect(screen.getByText('Devolución parcial')).toBeTruthy();
    const figures = screen.getByRole('heading', { name: 'Cifras' }).closest('section')!;
    expect(within(figures).getByText('Devuelto')).toBeTruthy();
    expect(within(figures).getAllByText('$500.00').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Borrar el cobro/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Borrar la devolución del 01/12/2026' })).toBeTruthy();
  });
});

describe('historial de alertas (Fase 12-1)', () => {
  it('las leídas en "Historial", de la más reciente a la más antigua', async () => {
    const n = (id: string, title: string, read: string | null) => ({
      id, type: 'dividend_due' as const, title, message: 'x', scheduled_for: '2026-12-01T14:00:00Z', sent_at: null, read_at: read,
      reference_id: 'k', reference_type: 'broker_dividend', created_at: '2026-12-01T14:00:00Z',
    });
    const body: UnreadNotificationsResponse = { count: 1, notifications: [n('u1', 'Sin leer', null)], history: [n('h2', 'Leída reciente', '2026-12-02T10:00:00Z'), n('h1', 'Leída vieja', '2026-12-01T10:00:00Z')] };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json(body))));
    withRouter(() => <AlertsPanelContent onNavigate={() => {}} />);
    await screen.findByRole('list', { name: 'Alertas sin leer' });
    const user = userEvent.setup();
    await user.click(screen.getByText('Historial (2)'));
    const history = screen.getByRole('list', { name: 'Historial de alertas leídas' });
    expect(within(history).getAllByRole('button').map((b) => within(b).getByText(/^Leída (reciente|vieja)$/).textContent)).toEqual(['Leída reciente', 'Leída vieja']);
    expect(within(history).queryByRole('button', { name: /Marcar como leída/ })).toBeNull();
  });
});
