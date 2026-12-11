import { Prisma } from '@prisma/client';
import type { ExpectedDividendDto, ExpectedDividendsResponse } from '@finanzapp/contracts';
import { dateStr, money } from '../common/serialize';
import { expectedDividends, monthStr, occurrenceKey, type ExpectedOccurrence } from './expected-dividends';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — lectura de los dividendos esperados de un usuario (una sola fuente
// para GET /brokers, GET /brokers/expected-dividends, el paquete, la confirmación,
// las alertas del panel y el calendario de avisos locales).
// ─────────────────────────────────────────────────────────────────────────

type Db = Prisma.TransactionClient | import('../prisma/prisma.service').PrismaService;

export interface ExpectedBook {
  occurrences: ExpectedOccurrence[];
  instruments: Map<string, { id: string; ticker: string; name: string | null; type: import('@prisma/client').InstrumentType; market: import('@prisma/client').InstrumentMarket }>;
  brokers: Map<string, { id: string; name: string }>;
}

export async function loadExpected(db: Db, userId: string, today: Date, horizonDays?: number): Promise<ExpectedBook> {
  const instruments = await db.instrument.findMany({ where: { userId, paysDividends: true } });
  if (!instruments.length) return { occurrences: [], instruments: new Map(), brokers: new Map() };
  const ids = instruments.map((i) => i.id);
  const [brokers, trades, resolutions, dividends] = await Promise.all([
    db.broker.findMany({ where: { userId, archivedAt: null }, select: { id: true, name: true } }),
    db.trade.findMany({ where: { userId, instrumentId: { in: ids } }, select: { brokerId: true, instrumentId: true, side: true, date: true, titles: true } }),
    db.expectedDividendResolution.findMany({ where: { userId, instrumentId: { in: ids } }, select: { brokerId: true, instrumentId: true, month: true } }),
    // Dividendos capturados a mano (los ligados a una confirmación ya cuentan como resueltos).
    db.dividend.findMany({ where: { userId, instrumentId: { in: ids }, expectedResolution: null }, select: { brokerId: true, instrumentId: true, date: true } }),
  ]);
  const occurrences = expectedDividends({
    instruments,
    brokerIds: brokers.map((b) => b.id),
    trades,
    resolvedKeys: new Set(resolutions.map((r) => occurrenceKey(r.brokerId, r.instrumentId, r.month))),
    dividendKeys: new Set(dividends.map((d) => occurrenceKey(d.brokerId, d.instrumentId!, monthStr(d.date)))),
    today,
    horizonDays,
  });
  return {
    occurrences,
    instruments: new Map(instruments.map((i) => [i.id, { id: i.id, ticker: i.ticker, name: i.name, type: i.type, market: i.market }])),
    brokers: new Map(brokers.map((b) => [b.id, b])),
  };
}

export function expectedDto(book: ExpectedBook, o: ExpectedOccurrence): ExpectedDividendDto {
  return {
    key: o.key,
    broker: book.brokers.get(o.brokerId)!,
    instrument: book.instruments.get(o.instrumentId)!,
    month: monthStr(o.month),
    due_date: dateStr(o.dueDate),
    titles: o.titles.toDecimalPlaces(6).toFixed(),
    per_share: o.perShare.toDecimalPlaces(6).toFixed(),
    estimated: money(o.estimated),
    due: o.due,
  };
}

// Orden: fecha estimada, clave de pizarra y nombre de la casa de bolsa.
const order = (a: ExpectedDividendDto, b: ExpectedDividendDto) =>
  a.due_date.localeCompare(b.due_date) || a.instrument.ticker.localeCompare(b.instrument.ticker) || a.broker.name.localeCompare(b.broker.name, 'es');

export function expectedResponse(book: ExpectedBook): ExpectedDividendsResponse {
  const all = book.occurrences.map((o) => expectedDto(book, o)).sort(order);
  return { pending: all.filter((o) => o.due), upcoming: all.filter((o) => !o.due) };
}
