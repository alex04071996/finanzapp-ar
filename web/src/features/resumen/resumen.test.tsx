import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MovementDto, SummaryResponse } from '@finanzapp/contracts';
import { setAccessToken } from '@/lib/api/client';
import { makeFormatters, MINUS } from '@/lib/format';
import { colorByAccount } from './AccountsChart';
import { KpiCards } from './KpiCards';
import { movementAmount } from './RecentActivity';
import { scheduleEvents } from './UpcomingPayments';
import { computeVariation } from './variation';

const fmt = makeFormatters('es-MX', 'MXN');

describe('formato es-MX', () => {
  it('moneda con signo menos tipográfico y signo siempre visible', () => {
    expect(fmt.money(64412.8)).toBe('$64,412.80');
    expect(fmt.money(-103.26)).toBe(`${MINUS}$103.26`);
    expect(fmt.signedMoney(12.84)).toBe('+$12.84');
    expect(fmt.signedMoney(-727.02)).toBe(`${MINUS}$727.02`);
    expect(fmt.compact(30000)).toBe('$30k');
    expect(fmt.signedPct(0.5)).toBe('+0.5%');
  });
});

describe('variación de indicadores', () => {
  it('disponible que sube → flecha arriba, signo +, VERDE', () => {
    expect(computeVariation(64412.8, 64066.36, 'up', fmt, 'x')).toMatchObject({ text: '↑ +0.5%', tone: 'good' });
  });
  it('deuda que BAJA es buena (verde) y la flecha sigue la dirección real', () => {
    expect(computeVariation(27622.44, 28773.38, 'down', fmt, 'x')).toMatchObject({
      text: `↓ ${MINUS}4.0%`,
      tone: 'good',
    });
  });
  it('gasto que sube es malo (rojo); disponible que baja es malo', () => {
    expect(computeVariation(1500, 1000, 'down', fmt, 'x')?.tone).toBe('bad');
    expect(computeVariation(900, 1000, 'up', fmt, 'x')?.tone).toBe('bad');
  });
  it('sin base (snapshot reconstruido sin deuda) → null ("—")', () => {
    expect(computeVariation(100, null, 'down', fmt, 'x')).toBeNull();
    expect(computeVariation(100, 0, 'down', fmt, 'x')).toBeNull();
  });
  it('sin cambio → neutro', () => {
    expect(computeVariation(100, 100, 'up', fmt, 'x')).toMatchObject({ text: '→ 0.0%', tone: 'neutral' });
  });
});

describe('próximos pagos', () => {
  it('mezcla fechas límite (con monto) y cortes futuros, ordenados por fecha', () => {
    const ev = scheduleEvents(
      [
        { card_id: 'a', card_name: 'Banco Sur', cut_off: { date: '2026-12-12', amount: '10.00' }, payment: { date: '2026-12-02', amount: '9721.34', days_until_due: 11 } },
        { card_id: 'b', card_name: 'Tarjeta Verde', cut_off: { date: '2026-11-23', amount: '1033.93' }, payment: null },
        { card_id: 'c', card_name: 'Viejo', cut_off: { date: '2026-11-01', amount: '1.00' }, payment: null }, // corte pasado → fuera
      ],
      '2026-11-21',
    );
    expect(ev.map((e) => `${e.date} ${e.card} ${e.kind}`)).toEqual([
      '2026-11-23 Tarjeta Verde cut_off',
      '2026-12-02 Banco Sur payment',
      '2026-12-12 Banco Sur cut_off',
    ]);
  });
});

describe('montos del feed', () => {
  const m = (over: Partial<MovementDto>): MovementDto => ({
    id: '1', operation_id: null, source: 'debit', kind: 'expense', flow: 'out', date: '2026-11-21', created_at: '',
    description: '', account: { id: 'a', name: 'Banco Centro', type: 'debit_account', archived: false }, counterpart: null,
    amount: '727.02', signed_amount: '-727.02', category: null, categorizable: true, installment: null, cycle_id: null, legs: [],
    cashback: null, editable: true, lock_reason: null, paid_card: null, recurring: null, ...over,
  });
  it('gasto en color de texto con −; ingreso/interés en verde con +; traspaso con la dirección', () => {
    expect(movementAmount(m({}), fmt)).toEqual({ text: `${MINUS}$727.02`, positive: false });
    expect(movementAmount(m({ kind: 'interest', flow: 'in', amount: '12.84' }), fmt)).toEqual({ text: '+$12.84', positive: true });
    expect(movementAmount(m({ kind: 'transfer', flow: 'in', amount: '500.00' }), fmt)).toEqual({ text: '+$500.00', positive: false });
  });
});

describe('gráfica de saldos', () => {
  it('el color sigue a la cuenta (id), no a su posición en la leyenda', () => {
    const a = colorByAccount(['z', 'a', 'm']);
    const b = colorByAccount(['m', 'z', 'a']);
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect(a.get('a')).toBe('var(--series-1)');
    expect(colorByAccount(['1', '2', '3', '4', '5']).get('5')).toBe('var(--muted-foreground)');
  });
});

// ── Render del bloque de indicadores con un summary real (forma del contrato) ──
function summary(over: Partial<SummaryResponse> = {}): SummaryResponse {
  return {
    snapshot_date: '2026-11-21',
    month_start: { month: '2026-11', debit_total: '64066.36', credit_debt_total: null, net_position: null, source: 'reconstructed' },
    gastos_debito_mes_anterior: '1240.50',
    credit: {
      card_schedule: [], total_cards: 1, current_debt: '0.00', deuda_a_pagar: '1307.06', deuda_total_credito: '27622.44',
      total_cashback: '0.00', upcoming_payments: [], active_installment_plans: { count: 0, total_remaining: '0.00' },
    },
    debit: {
      total_all_accounts: '64412.80', total_cash: '0.00', total_investment: '64412.80', total_balance: '64412.80',
      accounts: [], current_period: null,
    },
    net_position: '36790.36',
    gastos_debito_mes: '901.01',
    monthly_growth: { current_month: null, previous_month: null },
    alerts: { unread_notifications: 0, pending_credit_reconciliations: 0 },
    ...over,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<KpiCards />', () => {
  it('4 indicadores; deuda y neta sin base de inicio de mes → "—" con texto accesible', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(JSON.stringify(url.startsWith('/api/summary/series') ? { message: 'x' } : summary()), {
            status: url.startsWith('/api/summary/series') ? 500 : 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      ),
    );
    setAccessToken('t');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <KpiCards />
      </QueryClientProvider>,
    );
    const debit = (await screen.findByRole('heading', { name: 'Disponible en débito' })).closest('article')!;
    expect(within(debit).getByText('$64,412.80')).toBeTruthy();
    expect(within(debit).getByText('↑ +0.5%')).toBeTruthy();
    expect(within(debit).getByText('Inicio de mes: $64,066.36')).toBeTruthy();

    const debt = screen.getByRole('heading', { name: 'Deuda total de crédito' }).closest('article')!;
    expect(within(debt).getByText('—')).toBeTruthy();
    expect(within(debt).getByText(/Sin dato de comparación/)).toBeTruthy();
    expect(within(debt).getByText('A pagar este periodo: $1,307.06')).toBeTruthy();
    expect(within(debt).getByText('Comparación disponible a partir del 1 de diciembre')).toBeTruthy();
    // Con base presente no hay nota.
    expect(within(debit).queryByText(/Comparación disponible/)).toBeNull();

    const gastos = screen.getByRole('heading', { name: 'Gastos del mes (débito)' }).closest('article')!;
    expect(within(gastos).getByText(`↓ ${MINUS}27.4%`)).toBeTruthy(); // 901.01 vs 1240.50, bueno
    expect(within(gastos).getByText('Octubre completo: $1,240.50')).toBeTruthy();
  });
});

import { niceTicks } from './AccountsChart';
describe('eje Y de la gráfica', () => {
  it('marcas limpias desde 0 (sin 7.5k → "$8k")', () => {
    expect(niceTicks(29_337.73)).toEqual([0, 10_000, 20_000, 30_000]);
    expect(niceTicks(9_000)).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
    expect(fmt.compact(2_500)).toBe('$2.5k');
    expect(niceTicks(0)).toEqual([0]);
  });
});
