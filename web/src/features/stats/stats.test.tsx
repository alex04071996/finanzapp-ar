import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StatsMonthResponse, StatsTrendResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { parseMovementsSearch } from '@/features/movements/search';
import { catColor, movementsSearchFor, statsLabel } from './categories';
import { trimTrend } from './charts';
import { clampMonth, monthEnabled, parseStatsSearch, yearsBetween } from './search';
import { StatsPage } from './StatsPage';

// Fase 7a-2 — página Estadísticas: URL, rangos del selector, colores fijos,
// enlace a Movimientos, avisos de calidad y "Ver como tabla".

beforeAll(() => {
  // jsdom: ResizeObserver (ResponsiveContainer) y captura de puntero (Select de Radix).
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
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

const ref = (amount: string | null, delta: string | null = null, delta_pct: string | null = null) => ({ amount, delta, delta_pct });

const MONTH: StatsMonthResponse = {
  month: '2026-10',
  current_month: '2026-11',
  is_partial: false,
  first_month: '2026-06',
  totals: {
    expense: '1865.00', income: '1010.00', savings: '-855.00', savings_rate: '-84.65',
    credit_expense: '1315.00', debit_expense: '550.00', cashback: '5.00',
  },
  expense_prev: ref('200.00', '1665.00', '832.50'),
  expense_avg3: { ...ref('150.00', '1715.00', '1143.33'), months: 2 },
  categories: [
    { category: 'TECNOLOGIA', amount: '1200.00', share: '64.34', prev: ref('0.00', '1200.00', null), avg3: ref('0.00', '1200.00', null) },
    { category: 'SUPERMERCADO', amount: '300.00', share: '16.09', prev: ref('200.00', '100.00', '50.00'), avg3: ref('150.00', '150.00', '100.00') },
    { category: 'NONE', amount: '365.00', share: '19.57', prev: ref('0.00', '365.00', null), avg3: ref('0.00', '365.00', null) },
  ],
  income_categories: [
    { category: 'NOMINA', amount: '1000.00', share: '99.01' },
    { category: 'RENDIMIENTOS', amount: '10.00', share: '0.99' },
  ],
  quality: { uncategorized_amount: '365.00', uncategorized_share: '19.57', gaps: [], unregistered_expense: '0.00' },
};

const pt = (month: string, expense: string) => ({
  month, is_partial: false, expense, income: '1000.00', savings: '0.00', credit_expense: expense, debit_expense: '0.00',
  cashback: '1.00', uncategorized_share: '0.00', has_gap: false,
});
const TREND: StatsTrendResponse = {
  from: '2025-11',
  to: '2026-10',
  points: [pt('2025-11', '0.00'), pt('2026-06', '100.00'), pt('2026-10', '1865.00')],
  top_categories: ['TECNOLOGIA', 'SUPERMERCADO'],
  by_category: [
    { key: 'TECNOLOGIA', values: ['0.00', '0.00', '1200.00'] },
    { key: 'SUPERMERCADO', values: ['0.00', '100.00', '300.00'] },
    { key: 'OTHER', values: ['0.00', '0.00', '365.00'] },
  ],
  gaps: [],
};

describe('estado en la URL y selector de mes', () => {
  it('?month inválido se descarta; el mes se recorta a [primer mes, mes en curso]', () => {
    expect(parseStatsSearch({ month: '2026-10' })).toEqual({ month: '2026-10' });
    expect(parseStatsSearch({ month: '2026-13' })).toEqual({});
    expect(parseStatsSearch({ month: 7 })).toEqual({});
    expect(clampMonth('2027-01', '2026-11', '2026-06')).toBe('2026-11');
    expect(clampMonth('2025-01', '2026-11', '2026-06')).toBe('2026-06');
    expect(clampMonth(undefined, '2026-11', null)).toBe('2026-11');
    expect(yearsBetween('2025-06', '2026-11')).toEqual([2026, 2025]);
    expect(monthEnabled(2026, '05', '2026-06', '2026-11')).toBe(false);
    expect(monthEnabled(2026, '12', '2026-06', '2026-11')).toBe(false);
    expect(monthEnabled(2026, '06', '2026-06', '2026-11')).toBe(true);
  });

  it('colores fijos por categoría (tokens) y enlace a Movimientos de ese mes', () => {
    expect(catColor('TECNOLOGIA')).toBe('var(--cat-tecnologia)');
    expect(catColor('NONE')).toBe('var(--cat-none)');
    expect(catColor('OTHER')).toBe('var(--cat-other)');
    expect(statsLabel('NONE')).toBe('Sin categoría');
    expect(statsLabel('OTHER')).toBe('Otras');
    expect(movementsSearchFor('VIAJES', '2026-10')).toEqual({ range: 'month', month: '2026-10', category: ['VIAJES'] });
    // "Sin categoría": solo gastos (el filtro también traería depósitos sin categoría).
    expect(movementsSearchFor('NONE', '2026-10')).toEqual({ range: 'month', month: '2026-10', category: ['NONE'], kind: ['expense'] });
    // Lo acepta el filtro de Movimientos tal cual.
    expect(parseMovementsSearch({ range: 'month', month: '2026-10', category: ['NONE'], kind: ['expense'] })).toEqual({
      range: 'month', month: '2026-10', category: ['NONE'], kind: ['expense'],
    });
  });

  it('la tendencia empieza en el primer mes con datos (series alineadas)', () => {
    const t = trimTrend(TREND, '2026-06');
    expect(t.from).toBe('2026-06');
    expect(t.points.map((p) => p.month)).toEqual(['2026-06', '2026-10']);
    expect(t.by_category.map((s) => s.values)).toEqual([['0.00', '1200.00'], ['100.00', '300.00'], ['0.00', '365.00']]);
  });
});

function renderStats(url = '/stats?month=2026-10') {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string) => {
      calls.push(input);
      const body = input.startsWith('/api/stats/month') ? MONTH : input.startsWith('/api/stats/trend') ? TREND : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }),
  );
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const stats = createRoute({
    getParentRoute: () => root,
    path: '/stats',
    validateSearch: parseStatsSearch,
    component: function S() {
      return <StatsPage search={stats.useSearch()} />;
    },
  });
  const movements = createRoute({
    getParentRoute: () => root,
    path: '/movements',
    validateSearch: parseMovementsSearch,
    component: () => <p>Página de movimientos</p>,
  });
  const router = createRouter({ routeTree: root.addChildren([stats, movements]), history: createMemoryHistory({ initialEntries: [url] }) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return { calls, router };
}

describe('página Estadísticas', () => {
  it('indicadores, ranking con monto/%/variaciones, ingresos y aviso de "Sin categoría"', async () => {
    const { calls } = renderStats();
    await screen.findByRole('heading', { name: /Gasto por categoría · Octubre 2026/ });
    expect(calls.some((c) => c === '/api/stats/month?month=2026-10')).toBe(true);
    await waitFor(() => expect(calls.some((c) => c.startsWith('/api/stats/trend?to=2026-10&months=12'))).toBe(true));
    const kpis = screen.getByRole('group', { name: /Indicadores de Octubre 2026/ });
    expect(kpis.textContent).toContain('$1,865.00');
    expect(kpis.textContent).toContain('↑ +832.5%');
    const ranking = screen.getByRole('list', { name: /Ranking de categorías/ });
    const links = within(ranking).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual([
      'Tecnología: $1,200.00, 64.34% del gasto. Ver movimientos',
      'Supermercado: $300.00, 16.09% del gasto. Ver movimientos',
      'Sin categoría: $365.00, 19.57% del gasto. Ver movimientos',
    ]);
    expect(within(links[1]!).getByText(/Subió 50.0 % respecto a el mes anterior, desfavorable/)).toBeTruthy();
    const notices = screen.getByRole('list', { name: 'Avisos de calidad de datos' });
    expect(notices.textContent).toContain('19.57%');
    const fix = within(notices).getByRole('link', { name: 'Clasificar' });
    expect(fix.getAttribute('href')).toContain('category=');
    expect(fix.getAttribute('href')).toContain('kind=');
    expect(screen.getByRole('heading', { name: /Ingresos · Octubre 2026/ })).toBeTruthy();
    expect(screen.getByText('Nómina')).toBeTruthy();
  });

  it('"Ver como tabla" muestra los mismos números; clic en una categoría abre Movimientos filtrado', async () => {
    const user = userEvent.setup();
    const { router } = renderStats();
    const heading = await screen.findByRole('heading', { name: /Gasto por categoría · Octubre 2026/ });
    const block = heading.closest('section')!;
    await user.click(within(block).getByRole('button', { name: 'Ver como tabla' }));
    const table = within(block).getByRole('table');
    const rows = within(table).getAllByRole('row').map((r) => r.textContent);
    expect(rows[1]).toBe('Tecnología$1,200.0064.34%$0.00$0.00');
    expect(rows[rows.length - 1]).toBe('Total$1,865.00100%$200.00$150.00');
    await user.click(within(block).getByRole('button', { name: 'Ver como gráfica' }));
    await user.click(screen.getByRole('link', { name: /^Supermercado/ }));
    await screen.findByText('Página de movimientos');
    expect(router.state.location.search).toEqual({ range: 'month', month: '2026-10', category: ['SUPERMERCADO'] });
  });

  it('tendencias: tabla por categoría (5 + Otras) y de ingresos vs gastos', async () => {
    const user = userEvent.setup();
    renderStats();
    const heading = await screen.findByRole('heading', { name: /Tendencia por categoría · Junio 2026 a Octubre 2026/ });
    const block = heading.closest('section')!;
    await user.click(within(block).getByRole('button', { name: 'Ver como tabla' }));
    const rows = within(within(block).getByRole('table')).getAllByRole('row').map((r) => r.textContent);
    expect(rows[0]).toBe('MESTecnologíaSupermercadoOtrasTotal');
    expect(rows[1]).toBe('Octubre 2026$1,200.00$300.00$365.00$1,865.00');
    const ie = screen.getByRole('heading', { name: 'Ingresos vs gastos' }).closest('section')!;
    expect(within(ie).getByRole('img').getAttribute('aria-label')).toContain('ingresos $1,000.00, gastos $1,865.00');
  });
});
