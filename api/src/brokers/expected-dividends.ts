import { Prisma } from '@prisma/client';
import { addDays, clampedDate, dateOnly, utcParts } from '../common/timezone';
import { ZERO } from './broker-calc';

type Dec = Prisma.Decimal;

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — dividendos esperados (cálculo puro; no se guardan).
//  - Una ocurrencia por (casa de bolsa, emisora, mes de pago) con títulos > 0 en la
//    fecha estimada (día estimado; inexistente → último del mes). Sin títulos, no hay.
//  - Estimado = títulos en esa fecha × monto por título, al centavo (HALF_UP).
//  - Desde `dividends_from` (día 1 del mes en que se activó) y a lo más 400 días
//    atrás; hasta hoy = por confirmar; hasta hoy + horizonte = próximos (avisos).
//  - Ya resuelta (confirmada u omitida) o con un dividendo de esa emisora en esa
//    casa registrado en ese mes → no se genera.
// La clave es el MES (no la fecha): cambiar el día estimado no duplica nada.
// ─────────────────────────────────────────────────────────────────────────

export const MAX_BACK_DAYS = 400;
export const UPCOMING_DAYS = 60;

export interface DividendInstrument {
  id: string;
  paysDividends: boolean;
  dividendMonths: number[];
  dividendDay: number;
  dividendPerShare: Dec | null;
  dividendsFrom: Date | null;
}

export interface TradeForTitles {
  brokerId: string;
  instrumentId: string;
  side: 'buy' | 'sell';
  date: Date;
  titles: Dec;
}

export interface ExpectedOccurrence {
  key: string;
  brokerId: string;
  instrumentId: string;
  month: Date; // día 1
  dueDate: Date;
  titles: Dec;
  perShare: Dec;
  estimated: Dec; // 2 decimales
  due: boolean; // true = por confirmar (fecha ≤ hoy); false = próximo
}

export const monthStr = (d: Date): string => {
  const p = utcParts(d);
  return `${p.year}-${String(p.month + 1).padStart(2, '0')}`;
};
export const occurrenceKey = (brokerId: string, instrumentId: string, month: Date | string): string =>
  `${brokerId}:${instrumentId}:${typeof month === 'string' ? month : monthStr(month)}`;

/** Fecha estimada del mes (año, mes 1–12). */
export function dueDateOf(year: number, month1: number, day: number): Date {
  return clampedDate(year, month1 - 1, day);
}

/** Títulos de (casa, emisora) con operaciones de fecha ≤ `at`. */
export function titlesAt(trades: TradeForTitles[], brokerId: string, instrumentId: string, at: Date): Dec {
  let t = ZERO;
  for (const x of trades) {
    if (x.brokerId !== brokerId || x.instrumentId !== instrumentId || x.date > at) continue;
    t = x.side === 'buy' ? t.plus(x.titles) : t.minus(x.titles);
  }
  return t;
}

export function expectedDividends(input: {
  instruments: DividendInstrument[];
  brokerIds: string[]; // casas activas
  trades: TradeForTitles[];
  resolvedKeys: Set<string>;
  dividendKeys: Set<string>; // dividendos ya registrados: occurrenceKey(casa, emisora, mes)
  today: Date;
  horizonDays?: number;
}): ExpectedOccurrence[] {
  const { today } = input;
  const until = addDays(today, input.horizonDays ?? UPCOMING_DAYS);
  const floor = addDays(today, -MAX_BACK_DAYS);
  const out: ExpectedOccurrence[] = [];
  for (const ins of input.instruments) {
    if (!ins.paysDividends || !ins.dividendsFrom || !ins.dividendPerShare || !ins.dividendMonths.length) continue;
    const months = new Set(ins.dividendMonths);
    const start = ins.dividendsFrom > floor ? ins.dividendsFrom : floor;
    const s = utcParts(start);
    const e = utcParts(until);
    for (let y = s.year, m = s.month + 1; y < e.year || (y === e.year && m <= e.month + 1); m === 12 ? ((m = 1), y++) : m++) {
      if (!months.has(m)) continue;
      const due = dueDateOf(y, m, ins.dividendDay);
      if (due < start || due > until || due < ins.dividendsFrom) continue;
      const month = dateOnly(y, m - 1, 1);
      for (const brokerId of input.brokerIds) {
        const key = occurrenceKey(brokerId, ins.id, month);
        if (input.resolvedKeys.has(key) || input.dividendKeys.has(key)) continue;
        const titles = titlesAt(input.trades, brokerId, ins.id, due);
        if (!titles.gt(0)) continue;
        out.push({
          key,
          brokerId,
          instrumentId: ins.id,
          month,
          dueDate: due,
          titles,
          perShare: ins.dividendPerShare,
          estimated: titles.times(ins.dividendPerShare).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          due: due <= today,
        });
      }
    }
  }
  return out.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.key.localeCompare(b.key));
}
