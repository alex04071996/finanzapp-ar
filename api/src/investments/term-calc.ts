import { Prisma } from '@prisma/client';
import type { TermEstimate, TermInvestmentType, TermIsrRateApplied, TermIsrSegment } from '@finanzapp/contracts';
import { addDays, dateOnly, diffInDays } from '../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — cálculo PURO de las inversiones a plazo (probado en
// term-calc.spec contra cálculos a mano). Nada de esto se guarda: el devengado y
// el ISR son ESTIMADOS; al cerrar manda el monto real recibido.
//  - Al vencimiento: interés = P · r · d / base.
//  - A descuento (CETES): interés = títulos × VN − precio pagado;
//    precio sugerido = títulos × VN / (1 + r · d / base).
//  - ISR: capital × tasa del ejercicio × días de ese ejercicio / 365, por
//    ejercicio (redondeado), sumado. Días = fechas en [inicio, fin).
//  - Devengado a hoy: lineal (bruto × días transcurridos / días totales).
// ─────────────────────────────────────────────────────────────────────────

export type Dec = Prisma.Decimal;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
const r2 = (d: Dec) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const money = (d: Dec) => r2(d).toFixed(2);
const ISR_BASIS = 365;

export interface TermTerms {
  type: TermInvestmentType;
  amount: Dec; // capital (CETES: precio pagado)
  titles: number | null;
  faceValue: Dec | null; // VN por título
  annualRate: Dec; // % anual
  dayBasis: number; // 360 | 365
  startDate: Date;
  maturityDate: Date;
}

export const termDays = (start: Date, end: Date): number => diffInDays(end, start);

/** Precio sugerido de un CETES (VN total descontado a la tasa). */
export function suggestedPrice(titles: number, faceValue: Dec, annualRate: Dec, dayBasis: number, days: number): Dec {
  const face = faceValue.times(titles);
  return r2(face.div(D(1).plus(annualRate.div(100).times(days).div(dayBasis))));
}

/** Interés bruto al vencimiento. */
export function grossInterest(t: TermTerms): Dec {
  if (t.type === 'DESCUENTO') return r2(t.faceValue!.times(t.titles!).minus(t.amount));
  return r2(t.amount.times(t.annualRate).div(100).times(termDays(t.startDate, t.maturityDate)).div(t.dayBasis));
}

/**
 * Tasas de cada ejercicio que toca [inicio, vencimiento). Un ejercicio sin tasa
 * usa la del último ejercicio anterior que sí la tenga (o 0) y se marca `assumed`.
 */
export function isrRatesFor(start: Date, maturity: Date, table: ReadonlyMap<number, Dec>): TermIsrRateApplied[] {
  const first = start.getUTCFullYear();
  const last = addDays(maturity, -1).getUTCFullYear();
  const known = [...table.keys()].sort((a, b) => a - b);
  const out: TermIsrRateApplied[] = [];
  for (let y = first; y <= last; y++) {
    const exact = table.get(y);
    if (exact !== undefined) {
      out.push({ year: y, rate: exact.toFixed(4), assumed: false });
      continue;
    }
    const prev = known.filter((k) => k < y).pop();
    out.push({ year: y, rate: (prev !== undefined ? table.get(prev)! : ZERO).toFixed(4), assumed: true });
  }
  return out;
}

/** ISR por ejercicio entre `from` y `to` (exclusivo) con las tasas aplicadas. */
export function isrSegments(amount: Dec, from: Date, to: Date, rates: TermIsrRateApplied[]): TermIsrSegment[] {
  const segs: TermIsrSegment[] = [];
  if (to.getTime() <= from.getTime()) return segs;
  for (let y = from.getUTCFullYear(); y <= addDays(to, -1).getUTCFullYear(); y++) {
    const a = dateOnly(y, 0, 1).getTime() > from.getTime() ? dateOnly(y, 0, 1) : from;
    const b = dateOnly(y + 1, 0, 1).getTime() < to.getTime() ? dateOnly(y + 1, 0, 1) : to;
    const days = termDays(a, b);
    if (days <= 0) continue;
    const applied = rates.find((r) => r.year === y) ?? rates[rates.length - 1] ?? { year: y, rate: '0', assumed: true };
    const rate = D(applied.rate);
    segs.push({ year: y, days, rate: rate.toFixed(4), amount: money(amount.times(rate).div(100).times(days).div(ISR_BASIS)), assumed: applied.assumed || applied.year !== y });
  }
  return segs;
}

const sum = (segs: TermIsrSegment[]) => segs.reduce((a, s) => a.plus(D(s.amount)), ZERO);

/** Estimado completo a `today` (fecha civil). */
export function estimate(t: TermTerms, rates: TermIsrRateApplied[], today: Date): TermEstimate {
  const total = termDays(t.startDate, t.maturityDate);
  const until = today.getTime() < t.maturityDate.getTime() ? today : t.maturityDate;
  const elapsed = Math.min(Math.max(termDays(t.startDate, until), 0), total);
  const gross = grossInterest(t);
  const segs = isrSegments(t.amount, t.startDate, t.maturityDate, rates);
  const isr = sum(segs);
  const net = gross.minus(isr);
  const accruedGross = total > 0 ? r2(gross.times(elapsed).div(total)) : ZERO;
  const accruedIsr = elapsed > 0 ? sum(isrSegments(t.amount, t.startDate, addDays(t.startDate, elapsed), rates)) : ZERO;
  return {
    days_total: total,
    days_elapsed: elapsed,
    gross_interest: money(gross),
    isr: money(isr),
    isr_segments: segs,
    net_interest: money(net),
    expected_total: money(t.amount.plus(net)),
    accrued_gross: money(accruedGross),
    accrued_isr: money(accruedIsr),
    accrued_net: money(accruedGross.minus(accruedIsr)),
  };
}

/** Reparto del monto real recibido: capital que regresa y rendimiento (0 si hubo pérdida). */
export function splitReceived(capital: Dec, received: Dec): { capital: Dec; interest: Dec; result: Dec } {
  const result = received.minus(capital);
  return result.isNegative() ? { capital: received, interest: ZERO, result } : { capital, interest: result, result };
}
