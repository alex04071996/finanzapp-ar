import { Prisma } from '@prisma/client';
import { gapsTouching } from './known-gaps';
import { addMonths, average, avgMonths, emptyAgg, monthEnd, monthRange, pct, reference, topCategories, type MonthAgg } from './stats-compute';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('estadísticas — cálculo puro (Fase 7a-2)', () => {
  it('meses: suma/resta cruzando años, fin de mes y rangos', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2025-12', 1)).toBe('2026-01');
    expect(addMonths('2026-03', -11)).toBe('2025-04');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(monthEnd('2026-02')).toBe('2026-02-28');
    expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('promedio de 3 meses previos: solo los que existen desde el primer mes con datos', () => {
    expect(avgMonths('2026-03', '2025-01')).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(avgMonths('2026-03', '2026-02')).toEqual(['2026-02']);
    expect(avgMonths('2026-03', '2026-03')).toEqual([]);
    expect(avgMonths('2026-03', null)).toEqual([]);
    const v: Record<string, string> = { '2026-01': '100', '2026-02': '201' };
    expect(average(['2026-01', '2026-02'], (m) => D(v[m] ?? 0))!.toFixed(2)).toBe('150.50');
    expect(average([], () => D(1))).toBeNull();
  });

  it('variación: referencia nula o en cero → sin porcentaje', () => {
    expect(reference(D(150), null)).toEqual({ amount: null, delta: null, delta_pct: null });
    expect(reference(D(150), D(0))).toEqual({ amount: '0.00', delta: '150.00', delta_pct: null });
    expect(reference(D(90), D(120))).toEqual({ amount: '120.00', delta: '-30.00', delta_pct: '-25.00' });
    expect(pct(D(1), D(3))).toBe('33.33');
  });

  it('top 5 por total de la ventana (empates por nombre; negativos fuera)', () => {
    const agg = (e: Record<string, number>): MonthAgg => {
      const a = emptyAgg();
      for (const [k, v] of Object.entries(e)) a.expenseByCat.set(k as never, D(v));
      return a;
    };
    const aggs = new Map([
      ['2026-01', agg({ A: 10, B: 50, C: 5, NONE: 40, COMISIONES_INTERESES: -3 })],
      ['2026-02', agg({ A: 45, D: 20, E: 20, F: 1 })],
    ]);
    expect(topCategories(['2026-01', '2026-02'], aggs)).toEqual(['A', 'B', 'NONE', 'D', 'E']);
  });

  it('huecos conocidos: Banco Este toca junio y julio de 2026', () => {
    const gaps = [{ from: '2026-06', to: '2026-07', message: 'Faltan los movimientos de una cuenta cerrada.' }];
    expect(gapsTouching(gaps, '2026-07', '2026-07').length).toBe(1);
    expect(gapsTouching(gaps, '2026-08', '2026-11')).toEqual([]);
    expect(gapsTouching(gaps, '2025-12', '2026-06').length).toBe(1);
  });
});
