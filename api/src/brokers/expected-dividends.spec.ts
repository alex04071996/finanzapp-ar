import { Prisma } from '@prisma/client';
import { dueDateOf, expectedDividends, occurrenceKey, titlesAt, type DividendInstrument, type TradeForTitles } from './expected-dividends';

// Fase 10b-1 — casos hechos a mano.
const D = (v: string | number) => new Prisma.Decimal(v);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ins = (over: Partial<DividendInstrument> = {}): DividendInstrument => ({
  id: 'i1',
  paysDividends: true,
  dividendMonths: [11],
  dividendDay: 15,
  dividendPerShare: D('2.5'),
  dividendsFrom: day('2026-11-01'),
  ...over,
});
const buy = (brokerId: string, titles: number, date = '2026-10-01'): TradeForTitles => ({ brokerId, instrumentId: 'i1', side: 'buy', date: day(date), titles: D(titles) });
const sell = (brokerId: string, titles: number, date: string): TradeForTitles => ({ brokerId, instrumentId: 'i1', side: 'sell', date: day(date), titles: D(titles) });
const base = { brokerIds: ['A', 'B'], resolvedKeys: new Set<string>(), dividendKeys: new Set<string>(), today: day('2026-11-30') };

describe('dividendos esperados (Fase 10b-1)', () => {
  it('15 títulos en A y 10 en B, 2.50 por título → 37.50 y 25.00', () => {
    const r = expectedDividends({ ...base, instruments: [ins()], trades: [buy('A', 15), buy('B', 10)] });
    expect(r.map((o) => [o.brokerId, o.estimated.toFixed(2), o.due, o.dueDate.toISOString().slice(0, 10)])).toEqual([
      ['A', '37.50', true, '2026-11-15'],
      ['B', '25.00', true, '2026-11-15'],
    ]);
    expect(r[0].key).toBe(occurrenceKey('A', 'i1', '2026-11'));
  });

  it('tras vender todo en B (antes de la fecha estimada) solo queda el de A', () => {
    const r = expectedDividends({ ...base, instruments: [ins()], trades: [buy('A', 15), buy('B', 10), sell('B', 10, '2026-11-10')] });
    expect(r.map((o) => o.brokerId)).toEqual(['A']);
    // Vender DESPUÉS de la fecha estimada no lo quita (tenía títulos ese día).
    const late = expectedDividends({ ...base, instruments: [ins()], trades: [buy('A', 15), buy('B', 10), sell('B', 10, '2026-11-20')] });
    expect(late.map((o) => o.brokerId)).toEqual(['A', 'B']);
  });

  it('resuelto u omitido, o con dividendo ya registrado ese mes → no se genera', () => {
    const k = occurrenceKey('A', 'i1', '2026-11');
    const kB = occurrenceKey('B', 'i1', '2026-11');
    const r = expectedDividends({ ...base, resolvedKeys: new Set([k]), dividendKeys: new Set([kB]), instruments: [ins()], trades: [buy('A', 15), buy('B', 10)] });
    expect(r).toEqual([]);
  });

  it('desde el mes de activación; próximos dentro del horizonte; día inexistente → último del mes', () => {
    const i = ins({ dividendMonths: [2, 10, 11, 12], dividendDay: 31, dividendsFrom: day('2026-11-01') });
    const r = expectedDividends({ ...base, brokerIds: ['A'], instruments: [i], trades: [buy('A', 3)], horizonDays: 100 });
    expect(r.map((o) => [o.dueDate.toISOString().slice(0, 10), o.due])).toEqual([
      ['2026-11-30', true],
      ['2026-12-31', false],
      ['2027-02-28', false], // febrero: día 31 → 28
    ]);
    expect(dueDateOf(2027, 2, 31).toISOString().slice(0, 10)).toBe('2027-02-28');
  });

  it('sin activar, sin monto o sin títulos → nada; redondeo al centavo HALF_UP', () => {
    expect(expectedDividends({ ...base, instruments: [ins({ paysDividends: false })], trades: [buy('A', 15)] })).toEqual([]);
    expect(expectedDividends({ ...base, instruments: [ins()], trades: [] })).toEqual([]);
    const r = expectedDividends({ ...base, brokerIds: ['A'], instruments: [ins({ dividendPerShare: D('0.333333') })], trades: [buy('A', 1.5)] });
    expect(r[0].estimated.toFixed(2)).toBe('0.50'); // 0.4999995 → 0.50
    expect(titlesAt([buy('A', 15), sell('A', 5, '2026-11-01')], 'A', 'i1', day('2026-10-31')).toString()).toBe('15');
  });
});
