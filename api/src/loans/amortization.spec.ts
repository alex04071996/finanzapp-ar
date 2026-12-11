import { Prisma } from '@prisma/client';
import { buildSchedule, dueDates, fixedPayment, periodRate, termFor, totals } from './amortization';

// Fase 9-1 — tablas contra casos calculados A MANO (Python `decimal`, fuera del
// código): 10 000 al 24 % anual, con y sin IVA, mensual (6) y quincenal (4).
const d = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const rows = (r: ReturnType<typeof buildSchedule>) =>
  r.map((x) => [x.number, x.payment.toFixed(2), x.principal.toFixed(2), x.interest.toFixed(2), x.vat.toFixed(2), x.balance.toFixed(2)]);

describe('Fase 9-1 — amortización francesa', () => {
  it('mensual sin IVA: cuota 1 785.26; la última absorbe el redondeo', () => {
    const t = buildSchedule({ balance: d(10000), annualRate: 24, frequency: 'monthly', vat: false, firstDate: D('2026-01-31'), n: 6 });
    expect(rows(t)).toEqual([
      [1, '1785.26', '1585.26', '200.00', '0.00', '8414.74'],
      [2, '1785.26', '1616.97', '168.29', '0.00', '6797.77'],
      [3, '1785.26', '1649.30', '135.96', '0.00', '5148.47'],
      [4, '1785.26', '1682.29', '102.97', '0.00', '3466.18'],
      [5, '1785.26', '1715.94', '69.32', '0.00', '1750.24'],
      [6, '1785.24', '1750.24', '35.00', '0.00', '0.00'],
    ]);
    // El día 31 se clampa al último del mes.
    expect(t.map((r) => r.dueDate.toISOString().slice(0, 10))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
    expect(totals(t).interest.toFixed(2)).toBe('711.54');
  });

  it('mensual con IVA: cuota TOTAL fija 1 804.59 (interés + IVA = saldo × i × 1.16)', () => {
    const t = buildSchedule({ balance: d(10000), annualRate: 24, frequency: 'monthly', vat: true, firstDate: D('2026-01-15'), n: 6 });
    expect(rows(t)).toEqual([
      [1, '1804.59', '1572.59', '200.00', '32.00', '8427.41'],
      [2, '1804.59', '1609.07', '168.55', '26.97', '6818.34'],
      [3, '1804.59', '1646.40', '136.37', '21.82', '5171.94'],
      [4, '1804.59', '1684.60', '103.44', '16.55', '3487.34'],
      [5, '1804.59', '1723.68', '69.75', '11.16', '1763.66'],
      [6, '1804.57', '1763.66', '35.27', '5.64', '0.00'],
    ]);
  });

  it('quincenal (15 y último; i = anual ÷ 24), sin y con IVA', () => {
    const a = buildSchedule({ balance: d(10000), annualRate: 24, frequency: 'semimonthly', vat: false, firstDate: D('2026-03-15'), n: 4 });
    expect(rows(a)).toEqual([
      [1, '2562.81', '2462.81', '100.00', '0.00', '7537.19'],
      [2, '2562.81', '2487.44', '75.37', '0.00', '5049.75'],
      [3, '2562.81', '2512.31', '50.50', '0.00', '2537.44'],
      [4, '2562.81', '2537.44', '25.37', '0.00', '0.00'],
    ]);
    expect(a.map((r) => r.dueDate.toISOString().slice(0, 10))).toEqual(['2026-03-15', '2026-03-31', '2026-04-15', '2026-04-30']);
    const b = buildSchedule({ balance: d(10000), annualRate: 24, frequency: 'semimonthly', vat: true, firstDate: D('2026-03-15'), n: 4 });
    expect(rows(b)).toEqual([
      [1, '2572.92', '2456.92', '100.00', '16.00', '7543.08'],
      [2, '2572.92', '2485.42', '75.43', '12.07', '5057.66'],
      [3, '2572.92', '2514.25', '50.58', '8.09', '2543.41'],
      [4, '2572.91', '2543.41', '25.43', '4.07', '0.00'],
    ]);
  });

  it('abono: reduce plazo (misma cuota) vs reduce cuota (mismos pagos)', () => {
    // Tras el pago 2 (saldo 6 797.77), abono de 3 000 → saldo 3 797.77. A mano: 75.96 y 41.77 de interés;
    // la última paga 344.98 + 6.90 = 351.88.
    const i = periodRate(24, 'monthly');
    const term = buildSchedule({ balance: d('3797.77'), annualRate: 24, frequency: 'monthly', vat: false, firstDate: D('2026-03-31'), payment: d('1785.26'), startNumber: 3 });
    expect(term.map((r) => [r.number, r.payment.toFixed(2)])).toEqual([[3, '1785.26'], [4, '1785.26'], [5, '351.88']]);
    expect(term.at(-1)!.balance.toFixed(2)).toBe('0.00');
    expect(termFor(d('3797.77'), i, d('1785.26'), false)).toBe(3);
    const pay = buildSchedule({ balance: d('3797.77'), annualRate: 24, frequency: 'monthly', vat: false, firstDate: D('2026-03-31'), n: 4, startNumber: 3 });
    expect(pay.map((r) => r.number)).toEqual([3, 4, 5, 6]);
    expect(pay[0]!.payment.toFixed(2)).toBe(fixedPayment(d('3797.77'), i, 4, false).toFixed(2));
    expect(Number(pay[0]!.payment)).toBeLessThan(1785.26);
  });

  it('tasa 0 y cuota que no cubre el interés', () => {
    expect(rows(buildSchedule({ balance: d(1000), annualRate: 0, frequency: 'monthly', vat: false, firstDate: D('2026-01-10'), n: 3 })).map((r) => r[1])).toEqual(['333.33', '333.33', '333.34']);
    expect(termFor(d(10000), periodRate(24, 'monthly'), d(150), false)).toBeNull();
    expect(dueDates(D('2026-01-31'), 'semimonthly', 3).map((x) => x.toISOString().slice(0, 10))).toEqual(['2026-01-31', '2026-02-15', '2026-02-28']);
  });
});
