import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ClientsResponse, JobDetail, JobsResponse, MovementDto, NetWorthBreakdown, StatsMonthResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { makeFormatters } from '@/lib/format';
import { Breakdown } from '@/features/resumen/NetWorthBlock';
import { JobLinkPicker } from '@/features/movements/JobLinkPicker';
import { ExtraBlock } from '@/features/stats/StatsPage';
import { IncomePage, parseIncomeSearch } from './IncomePage';
import { JobDetailPage } from './JobDetailPage';
import { breakdownPreview, originBody, parseIncomeFilters, suggestVat, validateJob, validatePayment, type JobFormState } from './logic';

// Fase 11-1 — ingresos extra en la web: lista con por cobrar, cobro con desglose
// (vista previa 9 533.33 / 533.33 / 9 000.00 y cuerpo enviado), venta de servicio,
// detalle con cifras y borrar cobro, y el por cobrar de trabajos aparte en el Resumen.
// Fase 11-2: tipo y origen (alta rápida de un artículo, filtros en la URL y en el Excel),
// ligar un gasto ya registrado y el ingreso extra por tipo y origen en Estadísticas.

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
const JOB: JobDetail = {
  id: 'j1', client: { id: 'c1', name: 'Despacho Uno' }, description: 'Sitio web', kind: 'service', origin: null, agreed_amount: '23200.00', invoiced: true,
  income_category: 'TRABAJO_INDEPENDIENTE', date: '2026-10-05', status: 'open', note: null, covered: '11600.00', receivable: '11600.00',
  written_off: null, received: '9533.33', income: '9000.00', vat_payable: '533.33', costs: '1500.00', net_profit: '7500.00', payments_count: 1,
  next_expected: { due_date: '2027-01-15', remaining: '11600.00', overdue: false },
  expected_payments: [
    { id: 'e1', due_date: '2026-10-15', amount: '11600.00', remaining: '0.00', overdue: false },
    { id: 'e2', due_date: '2027-01-15', amount: '11600.00', remaining: '11600.00', overdue: false },
  ],
  collected_at: null, cancelled_at: null, created_at: '2026-10-05T00:00:00Z',
  payments: [
    {
      id: 'p1', date: '2026-10-15', account: ACC, net_amount: '9533.33', covered: '11600.00', vat_payable: '533.33', income: '9000.00', description: 'Cobro: Sitio web',
      breakdown: { subtotal: '10000.00', vat: '1600.00', isr_withheld: '1000.00', vat_withheld: '1066.67' }, created_at: '2026-10-15T00:00:00Z',
    },
  ],
  cost_items: [{ id: 'd1', source: 'debit', date: '2026-10-20', description: 'Hosting', amount: '1500.00', category: 'HOGAR_SERVICIOS', account: { id: 'a1', name: 'Nómina' } }],
};
const LIST: JobsResponse = {
  items: [
    JOB,
    { ...JOB, id: 'j2', description: 'Reparación', client: null, invoiced: false, status: 'collected', receivable: '0.00', income: '5000.00', net_profit: '5000.00', next_expected: null },
    { ...JOB, id: 'j3', description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', client: null, invoiced: false, status: 'collected', receivable: '0.00', income: '800.00', costs: '500.00', net_profit: '300.00', next_expected: null },
  ],
  totals: { receivable: '11600.00', open_count: 1, overdue_count: 0 },
  origins: ['Mercado Libre', 'Facebook'],
};
const CLIENTS: ClientsResponse = { items: [{ id: 'c1', name: 'Despacho Uno', note: null, jobs_count: 1, open_count: 1, receivable: '11600.00', created_at: '2026-10-05T00:00:00Z' }] };

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function mount(path: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url.startsWith('/api/jobs?')) return Promise.resolve(json(LIST));
    if (url === '/api/clients') return Promise.resolve(json(CLIENTS));
    if (url.startsWith('/api/jobs/')) return Promise.resolve(json(JOB));
    if (url === '/api/jobs/quick-sale') return Promise.resolve(json(JOB));
    if (url.startsWith('/api/movements/')) return Promise.resolve(json({ source: 'debit', id: 'm1', job: { id: 'j3', description: 'Audífonos', kind: 'item' }, rows_updated: 1 }));
    if (url.startsWith('/api/debit/accounts')) return Promise.resolve(json([{ id: 'a1', name: 'Nómina', is_sub_account: false, archived_at: null, total_balance: '50000.00' }]));
    return Promise.resolve(json([]));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({
    getParentRoute: () => root,
    path: '/income',
    validateSearch: parseIncomeSearch,
    component: function Page() {
      const { tab, kind, origin } = list.useSearch();
      return <IncomePage tab={tab === 'clients' ? 'clients' : 'jobs'} filters={{ kind, origin }} />;
    },
  });
  const detail = createRoute({ getParentRoute: () => root, path: '/income/$jobId', component: () => <JobDetailPage jobId="j1" /> });
  const router = createRouter({ routeTree: root.addChildren([list, detail]), history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('Ingresos extra — cálculo en el formulario', () => {
  it('vista previa de la factura: neto 9 533.33, IVA neto 533.33, ingreso 9 000.00 (cubre 11 600)', () => {
    expect(breakdownPreview({ subtotal: '10000', vat: '1600', isr: '1000', vatWithheld: '1066.67' })).toEqual({ net: '9533.33', vatPayable: '533.33', income: '9000.00', covered: '11600.00' });
    expect(suggestVat('10,000')).toBe('1600.00');
  });

  it('valida el cobro contra lo pendiente y la suma de los cobros esperados contra el acordado', () => {
    const base = { net: '7000', date: '2026-11-05', accountId: 'a1', withBreakdown: false, breakdown: { subtotal: '', vat: '', isr: '', vatWithheld: '' } };
    expect(validatePayment(base, '2026-11-20', '5000.00').net).toMatch(/pendiente/);
    expect(validatePayment({ ...base, net: '5000' }, '2026-11-20', '5000.00')).toEqual({});
    expect(validatePayment({ ...base, date: '2026-11-21' }, '2026-11-20').date).toBeTruthy();
    const job: JobFormState = { description: 'X', kind: 'service', origin: '', clientId: '', clientName: '', agreed: '12000', invoiced: false, source: 'TRABAJO_INDEPENDIENTE', date: '2026-10-01', note: '', expected: [{ date: '2026-10-10', amount: '6000' }, { date: '2026-12-10', amount: '5999.99' }] };
    expect(validateJob(job).expected).toMatch(/igual al monto acordado/);
    expect(validateJob({ ...job, expected: [{ date: '2026-10-10', amount: '6000' }, { date: '2026-12-10', amount: '6000' }] })).toEqual({});
  });
});

describe('Ingresos extra — lista', () => {
  it('por cobrar, trabajo abierto con avance y próximo cobro; cobrados plegados; pestañas en la URL', async () => {
    mount('/income');
    const totals = (await screen.findByRole('heading', { name: 'Resumen' })).closest('section')!;
    expect(within(totals).getByText('$11,600.00')).toBeTruthy();
    const open = screen.getByRole('list', { name: 'Trabajos abiertos' });
    expect(within(open).getByRole('link', { name: 'Sitio web' }).getAttribute('href')).toBe('/income/j1');
    expect(within(open).getByRole('img', { name: /Cobrado: 50 %/ })).toBeTruthy();
    expect(within(open).getByText(/Próximo cobro: 15\/01\/2027/)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Trabajos cobrados y cancelados' })).getByText('Reparación')).toBeTruthy();
    const tabs = screen.getByRole('navigation', { name: 'Ingresos extra' });
    expect(within(tabs).getByRole('link', { name: 'Clientes' }).getAttribute('href')).toBe('/income?tab=clients');
  });

  it('registrar cobro con desglose: manda el neto calculado y el desglose', async () => {
    const user = userEvent.setup();
    const calls = mount('/income');
    await user.click(await screen.findByRole('button', { name: 'Registrar cobro' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Con desglose de factura/ }));
    await user.type(within(dialog).getByLabelText('Subtotal'), '10000');
    expect((within(dialog).getByLabelText('IVA trasladado') as HTMLInputElement).value).toBe('1600.00');
    await user.type(within(dialog).getByLabelText('Retención de ISR'), '1000');
    await user.type(within(dialog).getByLabelText('Retención de IVA'), '1066.67');
    const preview = within(dialog).getByLabelText('Vista previa del cobro');
    expect(within(preview).getByText('$9,533.33')).toBeTruthy();
    expect(within(preview).getByText('$533.33')).toBeTruthy();
    expect(within(preview).getByText('$9,000.00')).toBeTruthy();
    await user.click(within(dialog).getByRole('combobox', { name: 'Cuenta destino' }));
    await user.click(await screen.findByRole('option', { name: /Nómina/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Registrar cobro' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/j1/payments')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/jobs/j1/payments')!.init.body));
    expect(body).toMatchObject({ account_id: 'a1', net_amount: 9533.33, breakdown: { subtotal: 10000, vat: 1600, isr_withheld: 1000, vat_withheld: 1066.67 } });
  });

  it('venta de servicio: trabajo + cobro en un paso (cliente nuevo por nombre)', async () => {
    const user = userEvent.setup();
    const calls = mount('/income');
    await user.click(await screen.findByRole('button', { name: 'Venta rápida' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Qué vendiste'), 'Reparación de laptop');
    await user.click(within(dialog).getByRole('combobox', { name: 'Cliente (opcional)' }));
    await user.click(await screen.findByRole('option', { name: 'Nuevo cliente…' }));
    await user.type(within(dialog).getByLabelText('Nombre del cliente'), 'Vecina');
    await user.type(within(dialog).getByLabelText('Neto recibido'), '5000');
    await user.click(within(dialog).getByRole('combobox', { name: 'Cuenta destino' }));
    await user.click(await screen.findByRole('option', { name: /Nómina/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Registrar venta' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/quick-sale')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/jobs/quick-sale')!.init.body));
    expect(body).toMatchObject({ client_name: 'Vecina', description: 'Reparación de laptop', kind: 'service', origin: null, account_id: 'a1', net_amount: 5000, invoiced: false, breakdown: null, income_category: 'TRABAJO_INDEPENDIENTE' });
  });

  it('venta rápida de un artículo con origen (sugerencias de los ya usados): fuente Venta, sin campo de costo', async () => {
    const user = userEvent.setup();
    const calls = mount('/income');
    await user.click(await screen.findByRole('button', { name: 'Venta rápida' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Artículo' }));
    await user.type(within(dialog).getByLabelText('Qué vendiste'), 'Audífonos');
    const origin = within(dialog).getByRole('combobox', { name: 'Origen (opcional)' }) as HTMLInputElement;
    expect([...origin.list!.querySelectorAll('option')].map((o) => o.value)).toEqual(['Mercado Libre', 'Facebook']);
    await user.type(origin, '  Mercado  Libre ');
    expect(within(dialog).queryByLabelText(/costo/i)).toBeNull();
    await user.type(within(dialog).getByLabelText('Neto recibido'), '800');
    await user.click(within(dialog).getByRole('combobox', { name: 'Cuenta destino' }));
    await user.click(await screen.findByRole('option', { name: /Nómina/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Registrar venta' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/quick-sale')).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/jobs/quick-sale')!.init.body));
    expect(body).toMatchObject({ description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', net_amount: 800, income_category: 'VENTA' });
    expect(body).not.toHaveProperty('cost');
  });

  it('filtros por tipo y origen en la URL: la lista y el Excel los mandan; filas con tipo y origen', async () => {
    expect(parseIncomeFilters({ kind: 'item', origin: 'Mercado Libre' })).toEqual({ kind: 'item', origin: 'Mercado Libre' });
    expect(parseIncomeFilters({ kind: 'x', origin: 'y'.repeat(61) })).toEqual({});
    expect(originBody('   ')).toBeNull();
    const user = userEvent.setup();
    const calls = mount('/income?kind=item&origin=Mercado%20Libre');
    expect(await screen.findByRole('heading', { name: 'Resumen (filtrado)' })).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs?status=all&kind=item&origin=Mercado%20Libre')).toBe(true));
    expect(screen.getByText('Artículo · Mercado Libre')).toBeTruthy();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/export?status=all&kind=item&origin=Mercado%20Libre')).toBe(true));
  });
});

describe('Ligar un gasto ya registrado (Fase 11-2)', () => {
  it('desde el detalle de un gasto BLOQUEADO: elige la venta y manda PATCH …/job', async () => {
    const user = userEvent.setup();
    const calls = mount('/income');
    await screen.findByRole('heading', { name: 'Resumen' });
    const m = { id: 'm1', source: 'debit', kind: 'expense', editable: false, job: null, categorizable: true } as unknown as MovementDto;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <JobLinkPicker m={m} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole('combobox', { name: 'Trabajo o venta' }));
    await user.click(await screen.findByRole('option', { name: 'Venta: Audífonos' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/movements/debit/m1/job' && c.init.method === 'PATCH')).toBe(true));
    expect(JSON.parse(String(calls.find((c) => c.url === '/api/movements/debit/m1/job')!.init.body))).toEqual({ job_id: 'j3' });
  });
});

describe('Estadísticas — ingreso extra por tipo y origen (Fase 11-2)', () => {
  it('dos tablas que suman el extra; "Sin trabajo" y "Sin origen" aparte; sin desglose (< v1.24.0) no se muestra', () => {
    const fmt = makeFormatters('es-MX', 'MXN');
    const data = {
      month: '2026-11',
      extra: {
        amount: '2450.00', share: '20.00',
        by_kind: [{ key: 'item', amount: '1950.00', share: '79.59' }, { key: 'service', amount: '300.00', share: '12.24' }, { key: null, amount: '200.00', share: '8.16' }],
        by_origin: [{ key: 'Mercado Libre', amount: '1950.00', share: '79.59' }, { key: '', amount: '300.00', share: '12.24' }, { key: null, amount: '200.00', share: '8.16' }],
      },
    } as unknown as StatsMonthResponse;
    const { unmount } = render(<ExtraBlock data={data} fmt={fmt} />);
    expect(screen.getByRole('table', { name: 'Por tipo' })).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Por tipo' })).getByRole('rowheader', { name: 'Artículo' })).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Por tipo' })).getByRole('rowheader', { name: 'Sin trabajo' })).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Por origen' })).getByRole('rowheader', { name: 'Sin origen' })).toBeTruthy();
    unmount();
    const { container } = render(<ExtraBlock data={{ ...data, extra: { amount: '2450.00', share: '20.00' } }} fmt={fmt} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('Ingresos extra — detalle', () => {
  it('cifras (ingreso, costos, ganancia neta, IVA neto como dato), esperados, cobros con desglose y borrar cobro', async () => {
    const user = userEvent.setup();
    const calls = mount('/income/j1');
    const figures = (await screen.findByRole('heading', { name: 'Cifras' })).closest('section')!;
    expect(within(figures).getByText('$7,500.00')).toBeTruthy();
    expect(within(figures).getByText(/IVA neto por pagar \(solo como dato/)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Cobros esperados' })).getByText('Cubierto')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Cobros del trabajo' })).getByText(/ret\. IVA/)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Costos ligados' })).getByText('Hosting')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Borrar el cobro del 15/10/2026' }));
    await user.click(await screen.findByRole('button', { name: 'Borrar cobro' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs/j1/payments/p1' && c.init.method === 'DELETE')).toBe(true));
  });
});

describe('Resumen — por cobrar de trabajos aparte (Fase 11-1)', () => {
  it('con servidor ≥ v1.23.0 separa préstamos y trabajos; sin el campo, una sola fila', () => {
    const fmt = makeFormatters('es-MX', 'MXN');
    const b: NetWorthBreakdown = { total: '0', available: '0', term: '0', receivable: '1000.00', properties: '0', loans_received: '0', cards: '0', deposits_held: '0', liquidity_net: '0', jobs_receivable: '11600.00' };
    const { unmount } = render(<Breakdown b={b} fmt={fmt} />);
    expect(screen.getByText('Por cobrar de préstamos')).toBeTruthy();
    expect(screen.getByText('Por cobrar de trabajos')).toBeTruthy();
    unmount();
    render(<Breakdown b={{ ...b, jobs_receivable: undefined }} fmt={fmt} />);
    expect(screen.getByText('Por cobrar')).toBeTruthy();
  });
});
