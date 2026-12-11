import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PendingOccurrence, RecurringTemplate } from '@finanzapp/contracts';
import { configureClient, setAccessToken } from '@/lib/api/client';
import { ConfirmOccurrenceDialog } from './ConfirmOccurrenceDialog';
import { PendingOccurrences } from './PendingOccurrences';
import { emptyTemplateForm, ruleText, sourceText, validateTemplate } from './labels';

// Fase 8a-1 — recurrentes en la web: validación de la plantilla, textos, lista
// "Por confirmar" (también como bloque del Resumen) y confirmación.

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

const T = (over: Partial<RecurringTemplate> = {}): RecurringTemplate => ({
  id: 't1', kind: 'debit_expense', account: { id: 'a1', name: 'Banco Centro', archived: false }, to_account: null, card: null, plan: null, loan: null,
  description: 'Renta', amount: '7000.00', category: 'HOGAR_SERVICIOS', cashback_percentage: null, mode: 'confirm', status: 'active',
  paused_reason: null, next_dates: ['2026-12-01'], pending_count: 1, created_at: '', updated_at: '',
  frequency: 'monthly', interval_months: null, start_date: '2026-01-31', end_type: 'none', end_date: null, max_occurrences: null,
  ...over,
});
const P = (over: Partial<PendingOccurrence> = {}, tpl: Partial<RecurringTemplate> = {}): PendingOccurrence => ({
  id: 'o1', template_id: 't1', due_date: '2026-11-25', status: 'por_confirmar', amount: null, movement_date: null,
  resolved_at: null, failure: null, movement: null, contribution_id: null, template: T(tpl), ...over,
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function withProviders(ui: React.ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <>{ui}</> });
  const rec = createRoute({ getParentRoute: () => root, path: '/recurring', component: () => <p>Página recurrentes</p> });
  const router = createRouter({ routeTree: root.addChildren([home, rec]), history: createMemoryHistory({ initialEntries: ['/'] }) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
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

describe('plantilla: validación y textos', () => {
  it('por tipo: cuenta / destino distinto / tarjeta; variable fuerza "pedir confirmación"', () => {
    const base = { ...emptyTemplateForm('2026-11-25'), description: 'Luz', amount: '500' };
    expect(validateTemplate(base)).toEqual({ ok: false, errors: { account_id: 'Elige la cuenta' } });
    const tr = validateTemplate({ ...base, kind: 'transfer', account_id: 'a', to_account_id: 'a' });
    expect(tr.ok ? null : tr.errors.to_account_id).toBe('Debe ser distinta de la de origen');
    const buy = validateTemplate({ ...base, kind: 'credit_purchase', card_id: 'c', cashback: '5', category: 'SUSCRIPCIONES' });
    expect(buy.ok && buy.value).toMatchObject({ kind: 'credit_purchase', card_id: 'c', cashback_percentage: 5, amount: 500 });
    expect(buy.ok && 'account_id' in buy.value).toBe(false);
    const variable = validateTemplate({ ...base, account_id: 'a', variable: true, amount: '', mode: 'auto', frequency: 'bimonthly' });
    expect(variable.ok && variable.value).toMatchObject({ amount: null, mode: 'confirm', frequency: 'bimonthly', interval_months: null });
    const nMonths = validateTemplate({ ...base, account_id: 'a', frequency: 'every_n_months', interval_months: '1' });
    expect(nMonths.ok ? null : nMonths.errors.interval_months).toBe('Entre 2 y 60 meses');
    const end = validateTemplate({ ...base, account_id: 'a', end_type: 'date', end_date: '2026-01-01' });
    expect(end.ok ? null : end.errors.end_date).toBeTruthy();
  });

  it('texto de la regla y de la cuenta', () => {
    expect(ruleText(T())).toBe('Cada mes, día 31');
    expect(ruleText(T({ frequency: 'every_n_months', interval_months: 3, end_type: 'count', max_occurrences: 4 }))).toBe('Cada 3 meses, día 31 · 4 veces');
    expect(ruleText(T({ frequency: 'semimonthly' }))).toBe('Día 15 y último de cada mes');
    expect(sourceText(T({ kind: 'transfer', to_account: { id: 'b', name: 'Ahorro', archived: true } }))).toBe('Banco Centro → Ahorro (archivada)');
  });
});

describe('Por confirmar', () => {
  it('bloque del Resumen: oculto sin pendientes; con pendientes muestra fijo/variable, motivo y "Ver todos"', async () => {
    stubFetch(() => json(200, { items: [] }));
    withProviders(<PendingOccurrences compact limit={5} />);
    await waitFor(() => expect(screen.queryByText(/Por confirmar/)).toBeNull());
    cleanup();
    stubFetch(() =>
      json(200, {
        items: [
          P(),
          P({ id: 'o2', template_id: 't2', failure: { code: 'INSUFFICIENT_FUNDS', message: 'Saldo insuficiente' } }, { id: 't2', description: 'Luz', amount: null }),
        ],
      }),
    );
    withProviders(<PendingOccurrences compact limit={5} />);
    expect(await screen.findByRole('heading', { name: 'Por confirmar (2)' })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Ocurrencias por confirmar' });
    expect(within(list).getByText('$7,000.00')).toBeTruthy();
    expect(within(list).getByText('Variable')).toBeTruthy();
    expect(within(list).getByText(/No se registró solo: Saldo insuficiente/)).toBeTruthy();
    expect(within(list).queryByRole('button', { name: 'Omitir' })).toBeNull(); // en el Resumen solo confirmar
    expect(screen.getByRole('link', { name: 'Ver todos' }).getAttribute('href')).toBe('/recurring');
  });

  it('confirmar una variable: el monto es obligatorio; se envía monto y fecha a …/occurrences/:date/confirm', async () => {
    const user = userEvent.setup();
    const calls = stubFetch((url) =>
      url.endsWith('/confirm')
        ? json(200, { occurrence: { ...P(), status: 'confirmada' } })
        : json(200, { ...T({ amount: null }), occurrences: [], variable_stats: { count: 3, last: '410.00', avg_last_6: '395.50', min: '380.00', max: '410.00' } }),
    );
    const onDone = vi.fn();
    withProviders(<ConfirmOccurrenceDialog occurrence={P({}, { amount: null, description: 'Luz' })} onOpenChange={() => {}} onDone={onDone} />);
    expect(await screen.findByText(/Último: \$410.00 · promedio de los últimos 3: \$395.50/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Confirmar y registrar' }));
    expect(screen.getByText('Monto mayor a 0 con máximo 2 decimales')).toBeTruthy();
    await user.type(screen.getByLabelText('Monto (variable)'), '432.10');
    await user.click(screen.getByRole('button', { name: 'Confirmar y registrar' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Registrado: Luz'));
    const post = calls.find((c) => c.url.endsWith('/confirm'))!;
    expect(post.url).toBe('/api/recurring/templates/t1/occurrences/2026-11-25/confirm');
    expect(JSON.parse(post.init.body as string)).toEqual({ amount: 432.1, date: '2026-11-25' });
  });

  it('confirmar dos veces: el 409 ALREADY_CONFIRMED se muestra tal cual', async () => {
    const user = userEvent.setup();
    stubFetch(() => json(409, { statusCode: 409, code: 'ALREADY_CONFIRMED', message: 'Esta ocurrencia ya estaba confirmada u omitida; no se registró de nuevo' }));
    withProviders(<ConfirmOccurrenceDialog occurrence={P()} onOpenChange={() => {}} onDone={() => {}} />);
    await user.click(await screen.findByRole('button', { name: 'Confirmar y registrar' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Esta ocurrencia ya estaba confirmada u omitida; no se registró de nuevo');
  });
});
