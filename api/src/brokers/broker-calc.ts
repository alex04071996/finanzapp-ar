import { Prisma } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — cálculos PUROS de la bolsa (probados a mano en broker-calc.spec.ts).
//  - Compra: costo = títulos × precio + comisión + IVA de la comisión.
//  - Venta: neto = títulos × precio − comisión − IVA.
//  - Costo promedio por (casa de bolsa, instrumento), SIN redondear: el costo de lo
//    vendido = costo acumulado × vendidos ÷ títulos; ganancia realizada = neto −
//    costo de lo vendido (informativa: no es ingreso). Se redondea solo al mostrar.
//  - Orden: fecha y luego captura. En ningún momento se tienen menos de 0 títulos.
//  - Retiro: parte "rendimiento" = mín(retiro, dividendos pendientes de retirar);
//    el resto es traspaso de capital.
// ─────────────────────────────────────────────────────────────────────────

export const ZERO = new Prisma.Decimal(0);
type Dec = Prisma.Decimal;

export interface TradeLike {
  id: string;
  instrumentId: string;
  side: 'buy' | 'sell';
  date: Date;
  createdAt: Date;
  titles: Dec;
  price: Dec;
  commission: Dec;
  vat: Dec;
  opening: boolean;
}

/** Compra: costo total; venta: neto recibido. */
export function tradeTotal(t: Pick<TradeLike, 'side' | 'titles' | 'price' | 'commission' | 'vat'>): Dec {
  const gross = t.titles.times(t.price);
  const fees = t.commission.plus(t.vat);
  return t.side === 'buy' ? gross.plus(fees) : gross.minus(fees);
}

/** Efecto sobre el efectivo de la casa de bolsa ("ya la tenía" no lo mueve). */
export function tradeCashEffect(t: Pick<TradeLike, 'side' | 'titles' | 'price' | 'commission' | 'vat' | 'opening'>): Dec {
  if (t.opening) return ZERO;
  const total = tradeTotal(t);
  return t.side === 'buy' ? total.negated() : total;
}

export interface PositionState {
  instrumentId: string;
  titles: Dec;
  cost: Dec; // costo de lo que se tiene (sin redondear)
  realized: Dec; // ganancia realizada acumulada
}

export const avgCost = (p: Pick<PositionState, 'titles' | 'cost'>): Dec => (p.titles.gt(0) ? p.cost.div(p.titles) : ZERO);

export interface TradeResult {
  avgAfter: Dec;
  realized: Dec | null; // solo ventas
}

export class OversellError extends Error {
  constructor(
    readonly instrumentId: string,
    readonly date: Date,
    readonly held: Dec,
    readonly selling: Dec,
  ) {
    super(`Venta de ${selling.toString()} títulos con ${held.toString()} en cartera`);
  }
}

export const tradeOrder = (a: Pick<TradeLike, 'date' | 'createdAt'>, b: Pick<TradeLike, 'date' | 'createdAt'>): number =>
  a.date.getTime() - b.date.getTime() || a.createdAt.getTime() - b.createdAt.getTime();

/**
 * Recorre las operaciones (de UNA casa de bolsa) en orden y devuelve la posición
 * por instrumento y el resultado de cada operación. Lanza OversellError si en algún
 * momento se vende más de lo que se tiene.
 */
export function replayTrades(trades: TradeLike[]): { positions: Map<string, PositionState>; results: Map<string, TradeResult> } {
  const positions = new Map<string, PositionState>();
  const results = new Map<string, TradeResult>();
  for (const t of [...trades].sort(tradeOrder)) {
    let p = positions.get(t.instrumentId);
    if (!p) {
      p = { instrumentId: t.instrumentId, titles: ZERO, cost: ZERO, realized: ZERO };
      positions.set(t.instrumentId, p);
    }
    if (t.side === 'buy') {
      p.titles = p.titles.plus(t.titles);
      p.cost = p.cost.plus(tradeTotal(t));
      results.set(t.id, { avgAfter: avgCost(p), realized: null });
      continue;
    }
    if (t.titles.gt(p.titles)) throw new OversellError(t.instrumentId, t.date, p.titles, t.titles);
    const soldCost = t.titles.eq(p.titles) ? p.cost : p.cost.times(t.titles).div(p.titles);
    const gain = tradeTotal(t).minus(soldCost);
    p.titles = p.titles.minus(t.titles);
    p.cost = p.cost.minus(soldCost);
    p.realized = p.realized.plus(gain);
    results.set(t.id, { avgAfter: avgCost(p), realized: gain });
  }
  return { positions, results };
}

/** Dividendos aún no retirados = Σ netos − Σ partes "rendimiento" de los retiros. */
export const dividendsPending = (dividendsNet: Dec, withdrawnYield: Dec): Dec => dividendsNet.minus(withdrawnYield);

/** Parte "rendimiento" propuesta de un retiro: mín(retiro, pendientes ≥ 0). */
export function proposedYield(amount: Dec, pending: Dec): Dec {
  const p = pending.gt(0) ? pending : ZERO;
  return amount.lt(p) ? amount : p;
}

/** División del retiro (la parte "rendimiento" solo se puede bajar respecto a la propuesta). */
export function splitWithdrawal(amount: Dec, pending: Dec, requested?: Dec | null): { yieldPart: Dec; capital: Dec } {
  const max = proposedYield(amount, pending);
  const yieldPart = requested === undefined || requested === null ? max : requested;
  if (yieldPart.lt(0) || yieldPart.gt(max)) throw new RangeError(`La parte de rendimiento va de 0 a ${max.toFixed(2)}`);
  return { yieldPart, capital: amount.minus(yieldPart) };
}

/** Valor de mercado: títulos × último precio (2 decimales); sin precio, el costo. */
export function marketValue(p: Pick<PositionState, 'titles' | 'cost'>, lastPrice: Dec | null): { value: Dec; priced: boolean } {
  if (!lastPrice) return { value: p.cost, priced: false };
  return { value: p.titles.times(lastPrice), priced: true };
}
