import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BudgetLine, BudgetMonthResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { DebitExpenseForm } from '@/features/movements/forms';
import { BudgetPage } from './BudgetPage';
import { initialValues } from './LimitsDialog';
import { budgetNotice, thresholdCrossings } from './logic';
import { splitNotice } from './BudgetWarning';

// Fase 8a-2 — presupuesto en la web: cruces de umbral (aviso al registrar),
// página (estado nunca solo color, enlace a Movimientos, ajuste del mes) y
// formulario de límites (solo lo que cambió).

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const L = (over: Partial<BudgetLine>): BudgetLine => ({
  key: 'SUPERMERCADO', limit: '3000.00', limit_source: 'base', base_limit: '3000.00', spent: '2100.00', committed: '0.00',
  committed_estimated: '0.00', available: '900.00', pct_used: 70, pct_with_committed: 70, status: 'ok', ...over,
});
const B = (over: Partial<BudgetMonthResponse> = {}): BudgetMonthResponse => ({
  month: '2026-11', current_month: '2026-11', editable: true, has_limits: true,
  global: L({ key: 'GLOBAL', limit: '20000.00', base_limit: '20000.00', spent: '15500.00', available: '4500.00', pct_used: 77.5, committed: '7450.01', committed_estimated: '450.01', pct_with_committed: 114.8 }),
  categories: [
    L({ key: 'TRANSPORTE', limit: '1000.00', base_limit: '1000.00', spent: '1220.00', available: '-220.00', pct_used: 122, status: 'over' }),
    L({ key: 'SUPERMERCADO', limit: '3500.00', limit_source: 'month', base_limit: '3000.00', spent: '2100.00', available: '1400.00', pct_used: 60 }),
  ],
  unlimited: [{ key: 'NONE', spent: '500.00', committed: '0.00' }],
  committed_items: [
    { template_id: 't1', description: 'Luz', category: 'HOGAR_SERVICIOS', date: '2026-11-25', amount: '450.01', estimated: true },
    { template_id: 't2', description: 'Agua', category: 'OTROS', date: '2026-11-29', amount: null, estimated: true },
  ],
  unestimated: [{ template_id: 't2', description: 'Agua', category: 'OTROS' }],
  ...over,
});

describe('cruces de umbral (aviso al registrar)', () => {
  const b = B({
    global: L({ key: 'GLOBAL', limit: '10000.00', spent: '7900.00' }),
    categories: [L({ key: 'SUPERMERCADO', limit: '1000.00', spent: '700.00' }), L({ key: 'TRANSPORTE', limit: '500.00', spent: '600.00', status: 'over' })],
  });
  it('categoría y global; un salto de varios niveles = una línea (el más alto)', () => {
    expect(thresholdCrossings(b, [{ category: 'SUPERMERCADO', amount: 120 }])).toEqual([
      { key: 'GLOBAL', level: 'p80', pct: 80 },
      { key: 'SUPERMERCADO', level: 'p80', pct: 82 },
    ]);
    expect(thresholdCrossings(b, [{ category: 'SUPERMERCADO', amount: 400 }])).toEqual([
      { key: 'GLOBAL', level: 'p80', pct: 83 },
      { key: 'SUPERMERCADO', level: 'over', pct: 110 },
    ]);
    expect(thresholdCrossings(b, [{ category: 'SUPERMERCADO', amount: 300 }])[1]).toEqual({ key: 'SUPERMERCADO', level: 'p100', pct: 100 });
  });
  it('sin categoría solo cuenta para el global; ya rebasado no vuelve a avisar; sin límite no avisa', () => {
    expect(thresholdCrossings(b, [{ category: null, amount: 50 }])).toEqual([]);
    expect(thresholdCrossings(b, [{ category: null, amount: 150 }])).toEqual([{ key: 'GLOBAL', level: 'p80', pct: 80 }]);
    expect(thresholdCrossings(b, [{ category: 'TRANSPORTE', amount: 10 }])).toEqual([]);
    expect(thresholdCrossings(b, [{ category: 'VIAJES', amount: 10 }])).toEqual([]);
    expect(budgetNotice(thresholdCrossings(b, [{ category: 'SUPERMERCADO', amount: 400 }]))).toBe(
      'Aviso de presupuesto: Global llegó al 83 % de su límite; Supermercado: límite rebasado (110 %).',
    );
  });
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return Promise.resolve(handler(url, init));
    }),
  );
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  return calls;
}
function mount(ui: React.ReactNode, path = '/budget') {
  const root = createRootRoute({ component: () => <Outlet /> });
  const budget = createRoute({ getParentRoute: () => root, path: '/budget', component: () => <>{ui}</> });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <>{ui}</> });
  const mov = createRoute({ getParentRoute: () => root, path: '/movements', component: () => <p>Movimientos</p> });
  const rec = createRoute({ getParentRoute: () => root, path: '/recurring', component: () => <p>Recurrentes</p> });
  const router = createRouter({ routeTree: root.addChildren([budget, home, mov, rec]), history: createMemoryHistory({ initialEntries: [path] }) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

describe('página Presupuesto', () => {
  it('global, categorías con estado en texto, enlace a Movimientos, sin límite y comprometido estimado', async () => {
    stubFetch(() => json(200, B()));
    mount(<BudgetPage search={{}} />);
    expect(await screen.findByRole('heading', { name: 'Global · Noviembre 2026' })).toBeTruthy();
    expect(screen.getByText(/Comprometido \(incluye \$450\.01 estimado\)/)).toBeTruthy();
    expect(screen.getByText(/con lo comprometido: 114\.8 %/)).toBeTruthy();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Excedido por $220.00')).toBeTruthy(); // no solo color
    expect(within(rows[1]!).getByRole('img').getAttribute('aria-label')).toContain('límite rebasado');
    expect(within(rows[2]!).getByText('Ajustado este mes')).toBeTruthy();
    const link = within(rows[1]!).getByRole('link', { name: 'Transporte' });
    expect(link.getAttribute('href')).toBe('/movements?range=month&month=2026-11&category=%5B%22TRANSPORTE%22%5D');
    expect(within(screen.getByRole('list', { name: 'Categorías sin límite' })).getByText('Sin categoría')).toBeTruthy();
    const committed = screen.getByRole('list', { name: 'Comprometido del mes' });
    expect(within(committed).getByText('Estimado')).toBeTruthy();
    expect(within(committed).getByText('Sin historial')).toBeTruthy();
    expect(screen.getByText(/No suman por no tener pagos previos: Agua/)).toBeTruthy();
  });

  it('ajustar el mes: envía solo lo que cambió a PUT /api/budget/months/:month', async () => {
    const user = userEvent.setup();
    const calls = stubFetch(() => json(200, B()));
    mount(<BudgetPage search={{}} />);
    await user.click(await screen.findByRole('button', { name: 'Ajustar noviembre' }));
    const field = await screen.findByLabelText('Supermercado');
    expect((field as HTMLInputElement).value).toBe('3500'); // ajuste vigente
    expect(screen.getByText('Base: $3,000.00')).toBeTruthy();
    await user.clear(field);
    await user.type(screen.getByLabelText('Transporte'), '1500');
    await user.click(screen.getByRole('button', { name: 'Guardar ajuste' }));
    await waitFor(() => expect(calls.some((c) => c.init.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.init.method === 'PUT')!;
    expect(put.url).toBe('/api/budget/months/2026-11');
    expect(JSON.parse(put.init.body as string)).toEqual({
      overrides: [
        { key: 'SUPERMERCADO', amount: null },
        { key: 'TRANSPORTE', amount: 1500 },
      ],
    });
  });

  it('valores iniciales: base para "Configurar límites"; solo ajustes para el mes', () => {
    const v = initialValues(B(), 'base');
    expect(v.SUPERMERCADO).toEqual({ value: '3000', base: '3000.00' });
    expect(v.VIAJES).toEqual({ value: '', base: null });
    expect(initialValues(B(), 'month').TRANSPORTE!.value).toBe('');
  });
});

describe('aviso al registrar un gasto (web)', () => {
  it('cruza el 80 %: el mensaje de éxito trae el aviso en su propia línea', async () => {
    const user = userEvent.setup();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
    const budget = B({
      month: today.slice(0, 7),
      current_month: today.slice(0, 7),
      global: L({ key: 'GLOBAL', limit: null, base_limit: null, available: null, pct_used: null, status: 'none' }),
      categories: [L({ key: 'SUPERMERCADO', limit: '1000.00', spent: '700.00' })],
    });
    stubFetch((url, init) => {
      if (url.startsWith('/api/budget')) return json(200, budget);
      if (url.startsWith('/api/debit/accounts')) return json(200, [{ id: 'a1', name: 'Banco Centro', is_sub_account: false, archived_at: null, total_balance: '5000.00' }]);
      if (init.method === 'POST') return json(201, { id: 'x' });
      return json(200, {});
    });
    const onSuccess = vi.fn();
    mount(<DebitExpenseForm defaultAccountId="a1" onSuccess={onSuccess} />, '/');
    await user.type(await screen.findByLabelText('Monto'), '150');
    await user.type(screen.getByLabelText('Descripción'), 'Súper');
    await user.click(screen.getByRole('combobox', { name: 'Categoría (opcional)' }));
    await user.click(await screen.findByRole('option', { name: 'Supermercado' }));
    await user.click(screen.getByRole('button', { name: 'Registrar gasto' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const [main, notice] = splitNotice(onSuccess.mock.calls[0]![0] as string);
    expect(main).toBe('Gasto registrado');
    expect(notice).toBe('Aviso de presupuesto: Supermercado llegó al 85 % de su límite.');
  });
});
