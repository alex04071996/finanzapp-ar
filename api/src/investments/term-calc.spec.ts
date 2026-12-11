import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { estimate, grossInterest, isrRatesFor, isrSegments, splitReceived, suggestedPrice, type TermTerms } from './term-calc';

const D = (v: string | number) => new Prisma.Decimal(v);
const d = (y: number, m: number, day: number) => dateOnly(y, m - 1, day);
const RATES = new Map([[2026, D('0.90')], [2027, D('0.68')]]);
const fixed = (basis: number): TermTerms => ({
  type: 'AL_VENCIMIENTO', amount: D('100000'), titles: null, faceValue: null, annualRate: D('10'), dayBasis: basis,
  startDate: d(2026, 6, 1), maturityDate: d(2026, 6, 29),
});

describe('inversiones a plazo — cálculo puro (Fase 10a-1, casos a mano)', () => {
  it('plazo fijo 100 000 al 10 %, 28 días: base 360 → 777.78; base 365 → 767.12', () => {
    expect(grossInterest(fixed(360)).toFixed(2)).toBe('777.78');
    expect(grossInterest(fixed(365)).toFixed(2)).toBe('767.12');
  });

  it('CETES 1 000 títulos de VN 10 al 7 %, 28 días, base 360 → precio 9 945.85, interés 54.15', () => {
    const price = suggestedPrice(1000, D('10'), D('7'), 360, 28);
    expect(price.toFixed(2)).toBe('9945.85');
    const t: TermTerms = { type: 'DESCUENTO', amount: price, titles: 1000, faceValue: D('10'), annualRate: D('7'), dayBasis: 360, startDate: d(2026, 6, 4), maturityDate: d(2026, 7, 2) };
    expect(grossInterest(t).toFixed(2)).toBe('54.15');
  });

  it('ISR de 100 000 del 2026-12-15 al 2027-01-12: 17 días al 0.90 % + 11 al 0.68 % = 41.92 + 20.49 = 62.41', () => {
    const rates = isrRatesFor(d(2026, 12, 15), d(2027, 1, 12), RATES);
    expect(rates).toEqual([{ year: 2026, rate: '0.9000', assumed: false }, { year: 2027, rate: '0.6800', assumed: false }]);
    const segs = isrSegments(D('100000'), d(2026, 12, 15), d(2027, 1, 12), rates);
    expect(segs.map((s) => [s.year, s.days, s.amount])).toEqual([[2026, 17, '41.92'], [2027, 11, '20.49']]);
    const t = { ...fixed(360), startDate: d(2026, 12, 15), maturityDate: d(2027, 1, 12) };
    expect(estimate(t, rates, d(2026, 12, 1)).isr).toBe('62.41');
  });

  it('ejercicio sin tasa: usa la del último con tasa y lo marca supuesto', () => {
    const rates = isrRatesFor(d(2027, 12, 1), d(2028, 2, 1), RATES);
    expect(rates).toEqual([{ year: 2027, rate: '0.6800', assumed: false }, { year: 2028, rate: '0.6800', assumed: true }]);
    expect(isrRatesFor(d(2025, 6, 1), d(2025, 7, 1), RATES)).toEqual([{ year: 2025, rate: '0.0000', assumed: true }]);
  });

  it('el día del vencimiento no cuenta para el ISR (vence el 1 de enero → solo el año de inicio)', () => {
    expect(isrRatesFor(d(2026, 12, 4), d(2027, 1, 1), RATES).map((r) => r.year)).toEqual([2026]);
  });

  it('estimado: devengado lineal a hoy, ISR a la fecha y neto esperado', () => {
    const t = fixed(360);
    const rates = isrRatesFor(t.startDate, t.maturityDate, RATES);
    const e = estimate(t, rates, d(2026, 6, 11)); // 10 de 28 días
    expect(e).toMatchObject({ days_total: 28, days_elapsed: 10, gross_interest: '777.78', accrued_gross: '277.78' });
    expect(e.isr).toBe('69.04'); // 100 000 × 0.90 % × 28 / 365
    expect(e.net_interest).toBe('708.74');
    expect(e.expected_total).toBe('100708.74');
    expect(e.accrued_isr).toBe('24.66'); // 10 días
    expect(e.accrued_net).toBe('253.12');
    expect(estimate(t, rates, d(2026, 8, 1)).days_elapsed).toBe(28); // tope
    expect(estimate(t, rates, d(2026, 5, 1)).accrued_gross).toBe('0.00'); // antes del inicio
  });

  it('monto real: ganancia → capital + rendimiento; pérdida → solo regresa lo recibido', () => {
    const gain = splitReceived(D('100000'), D('100708.74'));
    expect([gain.capital.toFixed(2), gain.interest.toFixed(2), gain.result.toFixed(2)]).toEqual(['100000.00', '708.74', '708.74']);
    const loss = splitReceived(D('100000'), D('99500'));
    expect([loss.capital.toFixed(2), loss.interest.toFixed(2), loss.result.toFixed(2)]).toEqual(['99500.00', '0.00', '-500.00']);
    const even = splitReceived(D('100'), D('100'));
    expect(even.interest.isZero()).toBe(true);
  });
});
