import { Prisma } from '@prisma/client';
import { avgCost, marketValue, OversellError, proposedYield, replayTrades, splitWithdrawal, tradeCashEffect, tradeTotal, type TradeLike } from './broker-calc';

// Fase 10b — casos calculados a mano (spec de la fase).
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let seq = 0;
const T = (side: 'buy' | 'sell', titles: string, price: string, commission: string, vat: string, date = '2026-11-02', over: Partial<TradeLike> = {}): TradeLike => ({
  id: `t${++seq}`,
  instrumentId: 'i1',
  side,
  date: new Date(`${date}T00:00:00Z`),
  createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, seq)),
  titles: D(titles),
  price: D(price),
  commission: D(commission),
  vat: D(vat),
  opening: false,
  ...over,
});

describe('broker-calc (Fase 10b)', () => {
  it('compra: títulos × precio + comisión + IVA (1 002.90 y 1 203.48)', () => {
    expect(tradeTotal(T('buy', '10', '100', '2.50', '0.40')).toFixed(2)).toBe('1002.90');
    expect(tradeTotal(T('buy', '10', '120', '3.00', '0.48')).toFixed(2)).toBe('1203.48');
  });

  it('costo promedio SIN redondear: 2 206.38 / 20 = 110.319; venta 5 @ 130 → ganancia 96.14', () => {
    const b1 = T('buy', '10', '100', '2.50', '0.40', '2026-11-02');
    const b2 = T('buy', '10', '120', '3.00', '0.48', '2026-11-03');
    const s1 = T('sell', '5', '130', '1.95', '0.312', '2026-11-04');
    const { positions, results } = replayTrades([s1, b2, b1]); // el orden de entrada no importa
    expect(results.get(b2.id)!.avgAfter.toString()).toBe('110.319');
    expect(tradeTotal(s1).toString()).toBe('647.738');
    const gain = results.get(s1.id)!.realized!;
    expect(gain.toString()).toBe('96.143'); // 647.738 − 551.595
    expect(gain.toFixed(2)).toBe('96.14');
    const p = positions.get('i1')!;
    expect(p.titles.toString()).toBe('15');
    expect(p.cost.toString()).toBe('1654.785');
    expect(avgCost(p).toString()).toBe('110.319'); // vender no mueve el promedio
  });

  it('no se vende más de lo que se tiene, en ningún momento (también con fecha pasada)', () => {
    const b1 = T('buy', '10', '100', '0', '0', '2026-11-05');
    const s1 = T('sell', '5', '130', '0', '0', '2026-11-04'); // antes de la compra
    expect(() => replayTrades([b1, s1])).toThrow(OversellError);
    expect(() => replayTrades([b1, T('sell', '10.000001', '1', '0', '0', '2026-11-06')])).toThrow(OversellError);
  });

  it('fracciones y venta total: costo a 0', () => {
    const b = T('buy', '0.5', '3000', '1', '0.16');
    const s = T('sell', '0.5', '3100', '1', '0.16', '2026-11-03');
    const { positions, results } = replayTrades([b, s]);
    expect(positions.get('i1')!.cost.toString()).toBe('0');
    expect(results.get(s.id)!.realized!.toFixed(2)).toBe('47.68'); // 1548.84 − 1501.16
  });

  it('efectivo: compra resta el costo, venta suma el neto, "ya la tenía" no lo mueve', () => {
    expect(tradeCashEffect(T('buy', '10', '100', '2.50', '0.40')).toFixed(2)).toBe('-1002.90');
    expect(tradeCashEffect(T('sell', '5', '130', '1.95', '0.312')).toString()).toBe('647.738');
    expect(tradeCashEffect(T('buy', '10', '100', '2.50', '0.40', '2026-11-02', { opening: true })).toString()).toBe('0');
  });

  it('retiro: pendientes 300 → 1 000 = 300 + 700; 200 = 200 y quedan 100; solo se baja', () => {
    expect(splitWithdrawal(D(1000), D(300))).toEqual({ yieldPart: D(300), capital: D(700) });
    const r = splitWithdrawal(D(200), D(300));
    expect(r.yieldPart.toString()).toBe('200');
    expect(r.capital.toString()).toBe('0');
    expect(D(300).minus(r.yieldPart).toString()).toBe('100');
    expect(splitWithdrawal(D(1000), D(300), D(50)).capital.toString()).toBe('950');
    expect(() => splitWithdrawal(D(1000), D(300), D(301))).toThrow(RangeError);
    expect(proposedYield(D(500), D(-10)).toString()).toBe('0');
  });

  it('valor de mercado: títulos × último precio; sin precio = costo (marcado)', () => {
    expect(marketValue({ titles: D(15), cost: D('1654.785') }, D('125.5'))).toEqual({ value: D('1882.5'), priced: true });
    expect(marketValue({ titles: D(15), cost: D('1654.785') }, null)).toEqual({ value: D('1654.785'), priced: false });
  });
});
