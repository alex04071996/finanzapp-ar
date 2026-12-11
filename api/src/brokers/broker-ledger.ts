import { Prisma, type Broker, type Instrument, type InstrumentPrice, type Trade } from '@prisma/client';
import { replayTrades, ZERO, type PositionState, type TradeResult } from './broker-calc';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — lectura del portafolio de un usuario (una sola fuente para la lista,
// el detalle, el Excel, el paquete y el patrimonio total del resumen).
// ─────────────────────────────────────────────────────────────────────────

type Db = Prisma.TransactionClient | import('../prisma/prisma.service').PrismaService;

export interface BrokerBook {
  broker: Broker;
  positions: Map<string, PositionState>;
  results: Map<string, TradeResult>;
  dividendsNet: Prisma.Decimal;
  withdrawnYield: Prisma.Decimal;
  lastUsedAt: Date | null;
  lastTrade: Trade | null;
  historyCount: number;
}

export interface Portfolio {
  books: BrokerBook[];
  instruments: Map<string, Instrument>;
  lastPrice: Map<string, InstrumentPrice>;
  trades: Trade[];
}

const later = (a: Date | null, b: Date | null): Date | null => (!a ? b : !b ? a : a > b ? a : b);

/** Último precio por instrumento (fecha más reciente; el manual ya reemplazó al del proveedor ese día). */
export async function lastPrices(db: Db, userId: string): Promise<Map<string, InstrumentPrice>> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT ON (instrument_id) id FROM instrument_prices
     WHERE user_id = ${userId} ORDER BY instrument_id, date DESC`;
  if (!rows.length) return new Map();
  const prices = await db.instrumentPrice.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
  return new Map(prices.map((p) => [p.instrumentId, p]));
}

export async function loadPortfolio(db: Db, userId: string): Promise<Portfolio> {
  const [brokers, instruments, trades, dividends, cash, lastPrice] = await Promise.all([
    db.broker.findMany({ where: { userId }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }] }),
    db.instrument.findMany({ where: { userId }, orderBy: { ticker: 'asc' } }),
    db.trade.findMany({ where: { userId } }),
    db.dividend.groupBy({ by: ['brokerId'], where: { userId }, _sum: { net: true }, _max: { createdAt: true }, _count: { _all: true } }),
    db.brokerCashMovement.groupBy({ by: ['brokerId'], where: { userId }, _sum: { yieldPart: true }, _max: { createdAt: true }, _count: { _all: true } }),
    lastPrices(db, userId),
  ]);
  const divBy = new Map(dividends.map((d) => [d.brokerId, d]));
  const cashBy = new Map(cash.map((c) => [c.brokerId, c]));
  const books = brokers.map((broker): BrokerBook => {
    const own = trades.filter((t) => t.brokerId === broker.id);
    const { positions, results } = replayTrades(own);
    const lastTrade = own.reduce<Trade | null>((a, t) => (!a || t.date > a.date || (t.date.getTime() === a.date.getTime() && t.createdAt > a.createdAt) ? t : a), null);
    const d = divBy.get(broker.id);
    const c = cashBy.get(broker.id);
    return {
      broker,
      positions,
      results,
      dividendsNet: d?._sum.net ?? ZERO,
      withdrawnYield: c?._sum.yieldPart ?? ZERO,
      lastUsedAt: later(later(own.reduce<Date | null>((a, t) => later(a, t.createdAt), null), d?._max.createdAt ?? null), c?._max.createdAt ?? null),
      lastTrade,
      historyCount: own.length + (d?._count._all ?? 0) + (c?._count._all ?? 0),
    };
  });
  return { books, instruments: new Map(instruments.map((i) => [i.id, i])), lastPrice, trades };
}

export interface BrokerPosition {
  cash: Prisma.Decimal;
  stocks: Prisma.Decimal; // valor de mercado (sin precio: costo)
  oldestPriceDate: Date | null;
  unpriced: number;
}

/** Para el resumen: efectivo en casas de bolsa y acciones a valor de mercado. */
export function brokerPositionOf(p: Portfolio): BrokerPosition {
  let cash = ZERO;
  let stocks = ZERO;
  let oldest: Date | null = null;
  let unpriced = 0;
  for (const b of p.books) {
    cash = cash.plus(b.broker.cashBalance);
    for (const pos of b.positions.values()) {
      if (!pos.titles.gt(0)) continue;
      const price = p.lastPrice.get(pos.instrumentId);
      if (!price) {
        stocks = stocks.plus(pos.cost.toDecimalPlaces(2));
        unpriced++;
        continue;
      }
      stocks = stocks.plus(pos.titles.times(price.price).toDecimalPlaces(2)); // por posición, como se muestra
      if (!oldest || price.date < oldest) oldest = price.date;
    }
  }
  return { cash, stocks, oldestPriceDate: oldest, unpriced };
}

export async function brokerPosition(db: Db, userId: string): Promise<BrokerPosition> {
  return brokerPositionOf(await loadPortfolio(db, userId));
}
