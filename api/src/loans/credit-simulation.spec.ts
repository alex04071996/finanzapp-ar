import { Prisma } from '@prisma/client';
import { defaultFirstPayment, simulateCredit } from './credit-simulation';
import { simulateCreditSeries } from '../projection/projection-compute';

// Fase 9-2 — simulador de crédito contra un caso calculado A MANO: precio 12 000,
// enganche 2 000 → financiado 10 000 al 24 % anual, 6 pagos mensuales (las tablas
// de amortization.spec). Con IVA: interés 200 + 168.55 + 136.37 + 103.44 + 69.75 +
// 35.27 = 713.38; IVA 32 + 26.97 + 21.82 + 16.55 + 11.16 + 5.64 = 114.14; total =
// 2 000 + 10 000 + 713.38 + 114.14 = 12 827.52. Sin IVA: interés 711.54 → 12 711.54.
const d = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const base = { price: d(12000), down: d(2000), annualRate: 24, n: 6, frequency: 'monthly' as const, firstDate: defaultFirstPayment('2027-01') };

describe('Fase 9-2 — simulador de crédito', () => {
  it('con IVA: cuota 1 804.59, intereses 713.38, IVA 114.14, total 12 827.52', () => {
    const { result } = simulateCredit({ ...base, vat: true });
    expect(result).toEqual({
      price: '12000.00', down_payment: '2000.00', financed: '10000.00', payment: '1804.59', last_payment: '1804.57', payments: 6,
      first_due: '2027-02-15', last_due: '2027-07-15', total_interest: '713.38', total_vat: '114.14', total_paid: '12827.52', extra_cost: '827.52',
    });
  });

  it('sin IVA: cuota 1 785.26, intereses 711.54, total 12 711.54', () => {
    const { result } = simulateCredit({ ...base, vat: false });
    expect(result).toMatchObject({ payment: '1785.26', last_payment: '1785.24', total_interest: '711.54', total_vat: '0.00', total_paid: '12711.54', extra_cost: '711.54' });
  });

  it('enganche igual o mayor al precio, o negativo → error; primer pago por omisión el 15 del mes siguiente', () => {
    expect(() => simulateCredit({ ...base, down: d(12000), vat: false })).toThrow('menor al precio');
    expect(() => simulateCredit({ ...base, down: d(-1), vat: false })).toThrow('negativo');
    expect(defaultFirstPayment('2026-12').toISOString().slice(0, 10)).toBe('2027-01-15');
  });

  it('"¿y si…?": enganche en el mes de compra, cuotas en su mes, meses bajo el colchón y cuotas fuera del horizonte', () => {
    const { rows } = simulateCredit({ ...base, vat: true });
    const s = simulateCreditSeries({
      months: ['2027-01', '2027-02', '2027-03'],
      freeAfter: [d(1000), d(1000), d(1000)],
      start: d(5000),
      cushion: d(4000),
      month: '2027-01',
      release: d(0),
      down: d(2000),
      payments: rows.map((r) => ({ month: r.dueDate.toISOString().slice(0, 7), amount: r.payment })),
    });
    // 5 000 + 1 000 − 2 000 = 4 000; + 1 000 − 1 804.59 = 3 195.41; + 1 000 − 1 804.59 = 2 390.82.
    expect(s).toEqual({
      outflows: ['2000.00', '1804.59', '1804.59'],
      balances: ['4000.00', '3195.41', '2390.82'],
      min_balance: '2390.82',
      min_month: '2027-03',
      below_cushion_months: ['2027-02', '2027-03'],
      beyond_horizon: 4,
    });
  });
});
