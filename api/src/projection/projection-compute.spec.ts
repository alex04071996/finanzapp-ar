import { Prisma } from '@prisma/client';
import type { Plan } from '@finanzapp/contracts';
import { installmentSchedule } from '../credit/installments/installment-schedule';
import { accumulate, prioritize, simulate } from './projection-compute';

// Fase 8b-2 — cálculo puro: cuotas hasta su último pago, colchón, prioridad de
// metas con libre insuficiente y el simulador.
const d = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

describe('Fase 8b-2 — proyección (puro)', () => {
  it('cuotas: desde el mes del pago del ciclo abierto y hasta el último cobro real', () => {
    const s = installmentSchedule(
      [
        { id: 'a', description: 'Pantalla', cardId: 'c1', cardName: 'Banco Sur', installmentAmount: d(1000), installmentsRemaining: 3 },
        { id: 'b', description: 'Bici', cardId: 'c2', cardName: 'Tarjeta Azul', installmentAmount: d(250.5), installmentsRemaining: 1 },
      ],
      new Map([['c1', '2026-12'], ['c2', '2027-01']]),
      '2026-11',
    );
    expect([...s.byMonth.entries()].map(([m, v]) => [m, v.toFixed(2)])).toEqual([
      ['2026-12', '1000.00'], ['2027-01', '1250.50'], ['2027-02', '1000.00'],
    ]);
    expect(s.items.map((i) => [i.description, i.first_month, i.last_month])).toEqual([['Bici', '2027-01', '2027-01'], ['Pantalla', '2026-12', '2027-02']]);
  });

  it('saldo acumulado y colchón (sin colchón: bajo = negativo)', () => {
    expect(accumulate(d(1000), [d(-300), d(-400), d(500)], d(500))).toEqual({ balances: [d(700), d(300), d(800)], below: [false, true, false] });
    expect(accumulate(d(100), [d(-200)], d(0)).below).toEqual([true]);
  });

  const P = (o: Partial<Plan>): Plan => ({
    id: 'x', kind: 'saving', name: 'x', target_amount: '1000.00', target_date: '2027-06-30', priority: 0, status: 'active', note: null,
    saved: '0.00', remaining: '1000.00', pct: 0, movement: null, contributions_count: 0, recurring_template_ids: [], completed_at: null,
    cancelled_at: null, created_at: '', suggestion: { pace: 'on_track', monthly: '500.00', fortnightly: null, months_left: 2, fortnights_left: null, estimated_month: null, avg_monthly_last3: null },
    ...o,
  });

  it('prioridad con libre insuficiente: cubierta, parcial, sin cubrir; sin fecha recibe lo sobrante', () => {
    const r = prioritize(
      [
        P({ id: 'c', name: 'C', priority: 2, remaining: '900.00', suggestion: { ...P({}).suggestion, monthly: '300.00' } }),
        P({ id: 'a', name: 'A', priority: 0, remaining: '1000.00' }),
        P({ id: 'n', name: 'Sin fecha', priority: 1, target_date: null, remaining: '2000.00', suggestion: { ...P({}).suggestion, pace: 'no_date', monthly: null } }),
        P({ id: 'b', name: 'B', priority: 3, remaining: '600.00', suggestion: { ...P({}).suggestion, monthly: '600.00' } }),
      ],
      d(700),
      '2027-01',
    );
    expect(r.map((p) => [p.name, p.status, p.allocated_monthly, p.estimated_month])).toEqual([
      ['A', 'covered', '500.00', '2027-02'], // 1000 ÷ 500 = 2 meses
      ['Sin fecha', 'no_date', '0.00', null], // no sobró nada
      ['C', 'partial', '200.00', '2027-05'], // 900 ÷ 200 = 5 meses
      ['B', 'uncovered', '0.00', null],
    ]);
  });

  it('simulador: contado vs meses sin intereses, liberando lo apartado; marca meses bajo el colchón', () => {
    const months = ['2027-01', '2027-02', '2027-03', '2027-04'];
    const r = simulate({ months, freeAfter: months.map(() => d(1000)), start: d(2000), cushion: d(1500), amount: d(3000), month: '2027-02', release: d(500) });
    expect(r.base.map((b) => b.toFixed(2))).toEqual(['3000.00', '4000.00', '5000.00', '6000.00']);
    const cash = r.options.find((o) => o.installments === 1)!;
    expect(cash).toMatchObject({ monthly: '3000.00', balances: ['3000.00', '1500.00', '2500.00', '3500.00'], min_balance: '1500.00', min_month: '2027-02', below_cushion_months: [] });
    const three = r.options.find((o) => o.installments === 3)!;
    expect(three).toMatchObject({ monthly: '1000.00', balances: ['3000.00', '3500.00', '3500.00', '3500.00'], beyond_horizon: 0 });
    expect(r.options.find((o) => o.installments === 6)!.beyond_horizon).toBe(3);
    const tight = simulate({ months, freeAfter: months.map(() => d(0)), start: d(2000), cushion: d(1500), amount: d(3000), month: '2027-01', release: d(0) });
    expect(tight.options[0]!.below_cushion_months).toEqual(months);
  });
});
