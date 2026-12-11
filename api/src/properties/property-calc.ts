import { Prisma } from '@prisma/client';
import { addDays, clampedDate, daysInMonth, utcParts } from '../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — cálculos PUROS de inmuebles (probados a mano en property-calc.spec.ts).
//  - Valor vigente = avalúo más reciente (fecha, luego captura).
//  - Capital = valor vigente − saldo de los préstamos vinculados.
//  - Depósito por devolver = recibido − devuelto − retenido (0 sin recibir).
//  - Rentabilidad del periodo = rentas cobradas − gastos ligados; rendimiento
//    anual = neto × 365 / días ÷ valor vigente (%, 2 decimales HALF_UP).
//  - Patrimonio total = disponible + a plazo + por cobrar + inmuebles (+ bolsa, 10b)
//    − préstamos recibidos − tarjetas − depósitos por devolver.
// ─────────────────────────────────────────────────────────────────────────

export const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

export interface ValuationLike {
  date: Date;
  createdAt: Date;
  value: Prisma.Decimal;
}

export function currentValuation<T extends ValuationLike>(vals: T[]): T | null {
  let best: T | null = null;
  for (const v of vals) {
    if (!best || v.date.getTime() > best.date.getTime() || (v.date.getTime() === best.date.getTime() && v.createdAt.getTime() > best.createdAt.getTime())) best = v;
  }
  return best;
}

export const equityOf = (value: Prisma.Decimal, loansOutstanding: Prisma.Decimal): Prisma.Decimal => value.minus(loansOutstanding);

export function depositHeld(c: { depositReceived: Prisma.Decimal | null; depositReturned: Prisma.Decimal | null; depositRetained: Prisma.Decimal | null }): Prisma.Decimal {
  if (!c.depositReceived) return ZERO;
  return c.depositReceived.minus(c.depositReturned ?? ZERO).minus(c.depositRetained ?? ZERO);
}

/** Días del periodo [from, to] (inclusive). */
export const daysBetween = (from: Date, to: Date): number => Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;

export function profitability(input: { rents: Prisma.Decimal; expenses: Prisma.Decimal; value: Prisma.Decimal | null; from: Date; to: Date }) {
  const days = daysBetween(input.from, input.to);
  const net = input.rents.minus(input.expenses);
  const annualYield =
    input.value && input.value.gt(0) && days > 0
      ? net.times(365).div(days).div(input.value).times(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : null;
  return { days, net, annualYield };
}

export interface NetWorthInput {
  available: Prisma.Decimal.Value;
  term: Prisma.Decimal.Value;
  receivable: Prisma.Decimal.Value;
  properties: Prisma.Decimal.Value;
  loansReceived: Prisma.Decimal.Value;
  cards: Prisma.Decimal.Value;
  depositsHeld: Prisma.Decimal.Value;
  brokerCash?: Prisma.Decimal.Value; // Fase 10b: efectivo en casas de bolsa
  stocks?: Prisma.Decimal.Value; // Fase 10b: acciones a valor de mercado
  jobsReceivable?: Prisma.Decimal.Value; // Fase 11-1: por cobrar de trabajos abiertos
}

export function netWorthOf(i: NetWorthInput): Prisma.Decimal {
  return D(i.available).plus(i.term).plus(i.receivable).plus(i.jobsReceivable ?? 0).plus(i.properties).plus(i.brokerCash ?? 0).plus(i.stocks ?? 0).minus(i.loansReceived).minus(i.cards).minus(i.depositsHeld);
}

/**
 * Plantilla mensual de la renta: el motor toma el DÍA del inicio de la regla
 * (día inexistente → último del mes). Para el día 29–31 el ancla se pone en el
 * mes más reciente que tenga ese día (≤ primer cobro), así los meses siguientes
 * no se quedan "cortos". `first` = primer cobro ≥ inicio del contrato. Si ese
 * ancla aún no pasa (contrato futuro) se usa `first`: ninguna fecha anterior al
 * primer cobro puede aparecer en las próximas fechas.
 */
export function rentSchedule(contractStart: Date, paymentDay: number, today: Date): { first: Date; anchor: Date } {
  const p = utcParts(contractStart);
  let first = clampedDate(p.year, p.month, paymentDay);
  if (first.getTime() < contractStart.getTime()) first = clampedDate(p.year, p.month + 1, paymentDay);
  const f = utcParts(first);
  let y = f.year;
  let m = f.month;
  for (let i = 0; i < 12 && daysInMonth(y, m) < paymentDay; i++) {
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
  }
  const anchor = clampedDate(y, m, paymentDay);
  return { first, anchor: anchor.getTime() < first.getTime() && anchor.getTime() >= today.getTime() ? first : anchor };
}

/** Última fecha "ya procesada" de la plantilla: ni antes de hoy ni antes del primer cobro. */
export function rentGeneratedThrough(today: Date, first: Date): Date {
  const a = addDays(today, -1);
  const b = addDays(first, -1);
  return a.getTime() > b.getTime() ? a : b;
}
