import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Plan, PlansResponse } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { makeFormatters } from '@/lib/format';
import { emptyTemplateForm, validateTemplate } from '@/features/recurring/labels';
import { PlansPage } from './PlansPage';
import { suggestionText } from './logic';

// Fase 8b-1 — metas en la web: disponible sin comprometer (con aviso), lista por
// prioridad con aportación sugerida, reordenar, retirar sin pasar lo apartado y
// la plantilla "aportación a meta".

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

const P = (over: Partial<Plan>): Plan => ({
  id: 'p1', kind: 'saving', name: 'Viaje', target_amount: '12000.00', target_date: '2027-04-30', priority: 0, status: 'active', note: null,
  saved: '2500.00', remaining: '9500.00', pct: 20.8, movement: null, contributions_count: 2, recurring_template_ids: [], completed_at: null,
  cancelled_at: null, created_at: '2026-10-01T00:00:00Z',
  suggestion: { pace: 'on_track', monthly: '1583.34', fortnightly: '730.77', months_left: 6, fortnights_left: 13, estimated_month: null, avg_monthly_last3: null },
  ...over,
});
const DATA: PlansResponse = {
  items: [
    P({}),
    P({ id: 'p2', kind: 'purchase', name: 'Pantalla', priority: 1, target_amount: '9000.00', saved: '4000.00', remaining: '5000.00', pct: 44.4, target_date: null,
      suggestion: { pace: 'no_date', monthly: null, fortnightly: null, months_left: null, fortnights_left: null, estimated_month: '2027-04', avg_monthly_last3: '1000.00' } }),
    P({ id: 'p3', name: 'Sofá', status: 'done', completed_at: '2026-10-20T00:00:00Z', movement: { source: 'debit', id: 'm', description: 'Sofá gris', amount: '5999.00', date: '2026-10-20' } }),
  ],
  summary: { debit_balance: '6000.00', reserved: '6500.00', available_uncommitted: '-500.00', overcommitted: true },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function mount() {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return Promise.resolve(json(200, url.startsWith('/api/plans') ? DATA : {}));
  }));
  setAccessToken('t');
  configureClient({ onSessionExpired: vi.fn(), requestReauth: vi.fn() });
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: '/plans', component: PlansPage });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: ['/plans'] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return calls;
}

describe('página Metas', () => {
  it('disponible sin comprometer con aviso, activas por prioridad con su sugerencia y cerradas aparte', async () => {
    mount();
    const list = await screen.findByRole('list', { name: 'Metas activas por prioridad' });
    expect(within(list).getAllByRole('listitem').map((li) => within(li).getAllByRole('button')[2]!.textContent)).toEqual(['Viaje', 'Pantalla']);
    expect(screen.getByText(/Saldo de débito \$6,000.00 − apartado en metas activas \$6,500.00/)).toBeTruthy();
    expect(screen.getByText(/Tus metas apartan más de lo que hay/)).toBeTruthy();
    expect(within(list).getByText('Aporta $1,583.34 al mes ($730.77 por quincena) para el 30/04/2027.')).toBeTruthy();
    expect(within(list).getByText(/a este ritmo \(\$1,000.00 al mes\) la alcanzas en Abril 2027/)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Metas cerradas' })).getByText(/Sofá gris/)).toBeTruthy();
  });

  it('bajar una meta envía el nuevo orden; retirar no deja pasar lo apartado', async () => {
    const user = userEvent.setup();
    const calls = mount();
    await user.click(await screen.findByRole('button', { name: 'Bajar Viaje' }));
    await waitFor(() => expect(calls.some((c) => c.init.method === 'PUT')).toBe(true));
    expect(JSON.parse(calls.find((c) => c.init.method === 'PUT')!.init.body as string)).toEqual({ ids: ['p2', 'p1'] });
    await user.click(screen.getAllByRole('button', { name: 'Retirar' })[0]!);
    await user.type(await screen.findByLabelText('Monto'), '3000');
    await user.click(screen.getByRole('button', { name: 'Registrar retiro' }));
    expect(screen.getByText('No puede superar lo apartado ($2,500.00)')).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/contributions'))).toBe(false);
  });
});

describe('textos y plantilla de aportación', () => {
  it('sugerencia atrasada y alcanzada', () => {
    const fmt = makeFormatters();
    expect(suggestionText(P({ suggestion: { ...P({}).suggestion, pace: 'overdue', monthly: '200.00' }, target_date: '2026-10-01' }), fmt)).toBe('Atrasada (fecha 01/10/2026): faltan $200.00.');
    expect(suggestionText(P({ suggestion: { ...P({}).suggestion, pace: 'reached' } }), fmt)).toBe('Objetivo alcanzado: ya puedes cerrarla.');
  });

  it('"aportación a meta": exige la meta y no envía cuenta, tarjeta ni categoría', () => {
    const base = { ...emptyTemplateForm('2026-11-26'), kind: 'plan_contribution' as const, description: 'Aportación: Viaje', amount: '1500', category: 'SUPERMERCADO' };
    expect(validateTemplate(base)).toEqual({ ok: false, errors: { plan_id: 'Elige la meta' } });
    const r = validateTemplate({ ...base, plan_id: 'p1' });
    expect(r.ok && r.value).toMatchObject({ kind: 'plan_contribution', plan_id: 'p1', amount: 1500, category: null });
    expect(r.ok && ('account_id' in r.value || 'card_id' in r.value)).toBe(false);
  });
});
