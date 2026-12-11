import { Prisma } from '@prisma/client';
import { fortnightsBetween, purchaseOptions, suggestion } from './plans-compute';

// Fase 8b-1 — aportación sugerida (sin rendimientos), quincenas y comparativa.
const d = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const D = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Fase 8b-1 — cálculo de metas', () => {
  it('con fecha: faltante ÷ meses y ÷ quincenas restantes, redondeado hacia arriba', () => {
    const s = suggestion({ target: d(10000), saved: d(1000), targetDate: D('2027-05-31'), today: D('2026-11-26'), last3Net: d(0) });
    // nov-2026 → may-2027 = 6 meses; quincenas: 30-nov, 15/31-dic, …, 15/31-may = 13.
    expect(s).toMatchObject({ pace: 'on_track', months_left: 6, fortnights_left: 13, monthly: '1500.00', fortnightly: '692.31' });
    expect(fortnightsBetween(D('2026-11-26'), D('2026-11-30'))).toBe(1);
    expect(fortnightsBetween(D('2026-11-30'), D('2026-12-14'))).toBe(0);
  });

  it('fecha este mes: al menos 1 mes y 1 quincena; vencida → atrasada con el faltante completo', () => {
    expect(suggestion({ target: d(300), saved: d(0), targetDate: D('2026-11-28'), today: D('2026-11-26'), last3Net: d(0) })).toMatchObject({
      months_left: 1, fortnights_left: 1, monthly: '300.00',
    });
    expect(suggestion({ target: d(300), saved: d(100), targetDate: D('2026-10-01'), today: D('2026-11-26'), last3Net: d(0) })).toMatchObject({
      pace: 'overdue', monthly: '200.00',
    });
  });

  it('sin fecha: sin sugerencia; "a este ritmo" con el promedio de 3 meses; alcanzada', () => {
    expect(suggestion({ target: d(3000), saved: d(600), targetDate: null, today: D('2026-11-26'), last3Net: d(900) })).toMatchObject({
      pace: 'no_date', monthly: null, avg_monthly_last3: '300.00', estimated_month: '2027-07', // 2400 ÷ 300 = 8 meses
    });
    expect(suggestion({ target: d(3000), saved: d(0), targetDate: null, today: D('2026-11-26'), last3Net: d(0) }).estimated_month).toBeNull();
    expect(suggestion({ target: d(3000), saved: d(3100), targetDate: D('2027-01-01'), today: D('2026-11-26'), last3Net: d(0) }).pace).toBe('reached');
  });

  it('comparativa: contado y 3/6/9/12/18/24 meses sin intereses (÷N HALF_UP, total = contado)', () => {
    const o = purchaseOptions(d(10000));
    expect(o.map((x) => [x.installments, x.monthly])).toEqual([
      [1, '10000.00'], [3, '3333.33'], [6, '1666.67'], [9, '1111.11'], [12, '833.33'], [18, '555.56'], [24, '416.67'],
    ]);
    expect(new Set(o.map((x) => x.total))).toEqual(new Set(['10000.00']));
  });
});
