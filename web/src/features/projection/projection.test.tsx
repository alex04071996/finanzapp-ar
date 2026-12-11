import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectionMonth, ProjectionResponse, ProjectionSimulationResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { ProjectionPage, parseProjectionSearch } from './ProjectionPage';

// Fase 8b-2 — página Proyección: meses bajo el colchón con texto (no solo color),
// aviso de menos de 3 meses, prioridad de metas y simulador (solo GET).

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

const M = (month: string, balance: string, below = false): ProjectionMonth => ({
  month, income: '20000.00', income_by_category: [{ key: 'NOMINA', amount: '20000.00' }], yields: '400.00', variable_expense: '12000.00',
  fixed: '5000.00', fixed_estimated: '450.00', installments: '1000.00', free: '2400.00', contributions: '1000.00', free_after: '1400.00', balance, below_cushion: below,
});
const DATA: ProjectionResponse = {
  horizon: 3, current_month: '2026-11', available: true,
  basis: { months: ['2026-09', '2026-10'], complete: false, income_avg: '20000.00', yields_avg: '400.00', expense_avg: '19000.00', variable_avg: '12000.00' },
  cushion: '12000.00', starting_balance: '10000.00',
  current: M('2026-11', '10000.00'),
  months: [M('2026-12', '11400.00', true), M('2027-01', '12800.00'), M('2027-02', '14200.00')],
  general: [
    { month: '2026-12', income: '20400.00', expense: '19000.00', free: '1400.00', balance: '11400.00', below_cushion: true },
    { month: '2027-01', income: '20400.00', expense: '19000.00', free: '1400.00', balance: '12800.00', below_cushion: false },
    { month: '2027-02', income: '20400.00', expense: '19000.00', free: '1400.00', balance: '14200.00', below_cushion: false },
  ],
  below_cushion_months: ['2026-12'],
  priority: {
    free_monthly: '2400.00',
    plans: [
      { plan_id: 'a', name: 'Fondo', priority: 0, target_date: '2027-06-30', needed_monthly: '2000.00', allocated_monthly: '2000.00', status: 'covered', estimated_month: '2027-06' },
      { plan_id: 'b', name: 'Viaje', priority: 1, target_date: '2027-03-31', needed_monthly: '3000.00', allocated_monthly: '400.00', status: 'partial', estimated_month: '2028-05' },
    ],
  },
  fixed_items: [{ template_id: 't', description: 'Luz', kind: 'expense', amount: '450.00', estimated: true }],
  installment_items: [{ transaction_id: 'x', description: 'Laptop', card: 'Banco Sur', monthly: '1000.00', first_month: '2026-12', last_month: '2027-03' }],
};
const SIM: ProjectionSimulationResponse = {
  amount: '9000.00', month: '2027-01', plan: null, months: ['2026-12', '2027-01', '2027-02'], base_balances: ['11400.00', '12800.00', '14200.00'], cushion: '12000.00',
  options: [
    { installments: 1, monthly: '9000.00', balances: ['11400.00', '3800.00', '5200.00'], min_balance: '3800.00', min_month: '2027-01', below_cushion_months: ['2026-12', '2027-01', '2027-02'], beyond_horizon: 0 },
    { installments: 3, monthly: '3000.00', balances: ['11400.00', '9800.00', '8200.00'], min_balance: '8200.00', min_month: '2027-02', below_cushion_months: ['2026-12', '2027-01', '2027-02'], beyond_horizon: 1 },
  ],
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
function mount() {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url.startsWith('/api/projection/simulate')) return Promise.resolve(json(SIM));
    if (url.startsWith('/api/projection')) return Promise.resolve(json(DATA));
    if (url.startsWith('/api/plans')) return Promise.resolve(json({ items: [], summary: {} }));
    return Promise.resolve(json({}));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: '/projection', component: () => <ProjectionPage search={{ horizon: 3 }} /> });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: ['/projection'] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('página Proyección', () => {
  it('aviso de menos de 3 meses, mes bajo el colchón con texto, desglose y prioridad', async () => {
    mount();
    expect(await screen.findByText(/Menos de 3 meses completos con datos: los promedios usan 2 meses/)).toBeTruthy();
    expect(screen.getByText('1 mes queda bajo el colchón')).toBeTruthy();
    const detail = screen.getByRole('heading', { name: 'Mes a mes (desglosada)' }).closest('section')!;
    expect(within(detail).getAllByText('Bajo colchón')).toHaveLength(1);
    expect(within(detail).getByRole('rowheader', { name: /Cuotas a meses/ })).toBeTruthy();
    expect(within(detail).getByText('incluye estimado')).toBeTruthy();
    const prio = screen.getByRole('list', { name: 'Prioridad de metas' });
    expect(within(prio).getByText('Cubierta')).toBeTruthy();
    expect(within(prio).getByText('Parcial')).toBeTruthy();
    expect(within(prio).getByText(/Asignado \$400.00\/mes · la alcanzarías en Mayo 2028/)).toBeTruthy();
  });

  it('simulador: solo GET con monto y mes; muestra contado vs meses y el colchón', async () => {
    const user = userEvent.setup();
    const calls = mount();
    await screen.findByRole('heading', { name: '¿Y si…? Simular una compra' });
    await user.type(screen.getByLabelText('Precio de contado'), '9000');
    await user.click(screen.getByRole('button', { name: 'Simular' }));
    const result = await screen.findByRole('region', { name: 'Resultado de la simulación' });
    expect(within(within(result).getByRole('table')).getByText('3 meses sin intereses')).toBeTruthy();
    expect(within(result).getAllByText(/3 mes\(es\) bajo colchón/)).toHaveLength(2);
    const sim = calls.find((c) => c.url.startsWith('/api/projection/simulate'))!;
    expect(sim.url).toBe('/api/projection/simulate?horizon=3&month=2026-12&amount=9000');
    await waitFor(() => expect(calls.every((c) => !c.init.method || c.init.method === 'GET')).toBe(true));
  });

  it('Fase 9-2 — con crédito: manda sus parámetros (GET) y muestra la fila de crédito con el colchón', async () => {
    const user = userEvent.setup();
    SIM.credit = {
      down_payment: '2000.00', financed: '7000.00', payment: '1263.21', payments: 6, total_paid: '9579.26', total_interest: '499.38', total_vat: '79.88',
      outflows: ['0.00', '2000.00', '1263.21'], balances: ['11400.00', '10800.00', '10336.79'], min_balance: '10336.79', min_month: '2027-02',
      below_cushion_months: ['2026-12', '2027-01', '2027-02'], beyond_horizon: 5,
    };
    const calls = mount();
    await screen.findByRole('heading', { name: '¿Y si…? Simular una compra' });
    await user.type(screen.getByLabelText('Precio de contado'), '9000');
    await user.click(screen.getByLabelText(/Comparar también a crédito/));
    await user.clear(screen.getByLabelText('Enganche'));
    await user.type(screen.getByLabelText('Enganche'), '2000');
    await user.type(screen.getByLabelText('Tasa anual (%)'), '24');
    await user.type(screen.getByLabelText('Número de pagos'), '6');
    await user.click(screen.getByRole('button', { name: 'Simular' }));
    const result = await screen.findByRole('region', { name: 'Resultado de la simulación' });
    expect(within(result).getByText('Crédito: 6 pagos')).toBeTruthy();
    expect(within(result).getAllByText(/3 mes\(es\) bajo colchón/).length).toBeGreaterThanOrEqual(3);
    const sim = calls.find((c) => c.url.startsWith('/api/projection/simulate'))!;
    expect(sim.url).toBe('/api/projection/simulate?horizon=3&month=2026-12&amount=9000&credit_down=2000&credit_rate=24&credit_term=6&credit_frequency=monthly&credit_vat=true');
    expect(calls.every((c) => !c.init.method || c.init.method === 'GET')).toBe(true);
    SIM.credit = null;
  });

  it('búsqueda en la URL: horizonte y vista válidos; lo demás se descarta', () => {
    expect(parseProjectionSearch({ horizon: '12', view: 'general' })).toEqual({ horizon: 12, view: 'general' });
    expect(parseProjectionSearch({ horizon: '5', view: 'x' })).toEqual({});
  });
});
