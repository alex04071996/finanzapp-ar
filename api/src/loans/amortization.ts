import { Prisma } from '@prisma/client';
import type { LoanFrequency } from '@finanzapp/contracts';
import { nextDates, type Rule } from '../recurring/recurrence';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — motor de amortización FRANCESA (función PURA, Prisma.Decimal,
// probado contra tablas calculadas a mano en amortization.spec.ts).
//
//  - Tasa por periodo i = tasa anual ÷ 100 ÷ 12 (mensual) o ÷ 24 (quincenal:
//    días 15 y último, la misma regla `semimonthly` de los recurrentes).
//  - CUOTA TOTAL fija (como la cotizan los bancos en México): con IVA sobre
//    intereses, la tasa efectiva es r = i × 1.16; sin IVA, r = i.
//    P = S·r / (1 − (1 + r)^−n), redondeada HALF_UP al centavo; r = 0 → S ÷ n.
//  - Por periodo: interés = S·i (HALF_UP), IVA = 16 % del interés (HALF_UP),
//    capital = P − interés − IVA. La ÚLTIMA cuota paga todo el saldo que quede
//    (absorbe el redondeo), así el saldo termina en 0.00 exacto.
//  - Abono extra: "reduce plazo" conserva P y n = ⌈−ln(1 − S·r/P) ÷ ln(1 + r)⌉;
//    "reduce cuota" conserva los pagos restantes y recalcula P.
// ─────────────────────────────────────────────────────────────────────────

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
export const VAT_RATE = D('0.16');
const round = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface ScheduleRow {
  number: number;
  dueDate: Date;
  payment: Prisma.Decimal;
  principal: Prisma.Decimal;
  interest: Prisma.Decimal;
  vat: Prisma.Decimal;
  balance: Prisma.Decimal;
}

export function periodRate(annualRate: Prisma.Decimal.Value, frequency: LoanFrequency): Prisma.Decimal {
  return D(annualRate).div(100).div(frequency === 'monthly' ? 12 : 24);
}

const effective = (i: Prisma.Decimal, vat: boolean) => (vat ? i.times(D(1).plus(VAT_RATE)) : i);

/** Cuota total fija para saldar `balance` en `n` pagos. */
export function fixedPayment(balance: Prisma.Decimal, i: Prisma.Decimal, n: number, vat: boolean): Prisma.Decimal {
  if (n <= 0) throw new Error('n debe ser ≥ 1');
  const r = effective(i, vat);
  if (r.isZero()) return round(balance.div(n));
  return round(balance.times(r).div(D(1).minus(D(1).plus(r).pow(-n))));
}

/** Pagos necesarios con la cuota `payment` (reduce plazo). null si la cuota no cubre ni el interés. */
export function termFor(balance: Prisma.Decimal, i: Prisma.Decimal, payment: Prisma.Decimal, vat: boolean): number | null {
  if (balance.lte(0)) return 0;
  const r = effective(i, vat);
  if (r.isZero()) return balance.div(payment).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber();
  const x = D(1).minus(balance.times(r).div(payment));
  if (x.lte(0)) return null;
  return x.ln().negated().div(D(1).plus(r).ln()).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber();
}

/** Fechas de pago desde `first` (mensual: el día de `first`, clampado; quincenal: 15 y último). */
export function dueDates(first: Date, frequency: LoanFrequency, count: number): Date[] {
  const rule: Rule = { frequency, intervalMonths: null, startDate: first, endType: 'none', endDate: null, maxOccurrences: null };
  return nextDates(rule, first, count);
}

/**
 * Tabla desde un saldo. `payment` fijo (reduce plazo / conciliación) o se
 * calcula con `n`. `startNumber`: el número de la primera fila (continúa tras
 * regenerar). Las filas pasadas NO se pasan aquí: solo lo pendiente.
 */
export function buildSchedule(input: {
  balance: Prisma.Decimal;
  annualRate: Prisma.Decimal.Value;
  frequency: LoanFrequency;
  vat: boolean;
  firstDate: Date;
  n?: number;
  payment?: Prisma.Decimal;
  startNumber?: number;
}): ScheduleRow[] {
  const i = periodRate(input.annualRate, input.frequency);
  let n = input.n ?? 0;
  let P = input.payment ?? null;
  if (P) {
    const t = termFor(input.balance, i, P, input.vat);
    if (t === null) throw new Error('La cuota no cubre el interés del periodo');
    n = t;
  } else {
    P = fixedPayment(input.balance, i, n, input.vat);
  }
  const dates = dueDates(input.firstDate, input.frequency, n);
  const rows: ScheduleRow[] = [];
  let B = input.balance;
  for (let k = 0; k < n; k++) {
    const interest = round(B.times(i));
    const vat = input.vat ? round(interest.times(VAT_RATE)) : ZERO;
    const last = k === n - 1;
    let principal = P.minus(interest).minus(vat);
    if (last || principal.gte(B)) principal = B;
    if (principal.lt(0)) principal = ZERO;
    B = B.minus(principal);
    rows.push({
      number: (input.startNumber ?? 1) + k,
      dueDate: dates[k]!,
      payment: principal.plus(interest).plus(vat),
      principal,
      interest,
      vat,
      balance: B,
    });
    if (B.isZero()) break;
  }
  return rows;
}

export function totals(rows: ScheduleRow[]) {
  return rows.reduce(
    (a, r) => ({ paid: a.paid.plus(r.payment), interest: a.interest.plus(r.interest), vat: a.vat.plus(r.vat) }),
    { paid: ZERO, interest: ZERO, vat: ZERO },
  );
}

export { D as dec, ZERO as DEC_ZERO };
