import { Prisma } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — cálculo PURO de ingresos extra (sin BD). Reglas en ARCHITECTURE §4
// "Ingresos extra" y en contracts/jobs.d.ts. Probado en job-calc.spec.ts.
//  - Cubierto: con desglose, subtotal + IVA (= neto + retenciones); sin desglose, el neto.
//  - IVA neto por pagar = IVA trasladado − IVA retenido (solo dato).
//  - Ingreso = neto − IVA neto por pagar (sin desglose: el neto).
//  - Por cobrar = acordado − Σ cubierto. Ganancia neta = Σ ingreso − Σ costos.
//  - Cobros esperados: lo cubierto se aplica del más antiguo al más reciente.
// La app no hace contabilidad fiscal: el desglose solo reparte lo recibido.
// ─────────────────────────────────────────────────────────────────────────

export const ZERO = new Prisma.Decimal(0);
export const dec = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
/** Montos del cable (number) a centavos exactos. */
export const cents = (v: Prisma.Decimal.Value) => dec(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface Breakdown {
  subtotal: Prisma.Decimal;
  vat: Prisma.Decimal;
  isrWithheld: Prisma.Decimal;
  vatWithheld: Prisma.Decimal;
}

export interface PaymentFigures {
  covered: Prisma.Decimal;
  vatPayable: Prisma.Decimal;
  income: Prisma.Decimal;
}

/** Neto que debería llegar con ese desglose. */
export function breakdownNet(b: Breakdown): Prisma.Decimal {
  return b.subtotal.plus(b.vat).minus(b.isrWithheld).minus(b.vatWithheld);
}

/** Mensaje de error si el desglose no cuadra con el neto (al centavo); null si cuadra. */
export function breakdownError(net: Prisma.Decimal, b: Breakdown): string | null {
  if (!b.subtotal.gt(0)) return 'El subtotal debe ser mayor a 0';
  if (b.vat.lt(0) || b.isrWithheld.lt(0) || b.vatWithheld.lt(0)) return 'El IVA y las retenciones no pueden ser negativos';
  const expected = breakdownNet(b);
  if (!expected.equals(net)) {
    return `El desglose no cuadra: subtotal + IVA − retenciones = ${money(expected)} y el neto recibido es ${money(net)}`;
  }
  return null;
}

export function paymentFigures(net: Prisma.Decimal, b: Breakdown | null): PaymentFigures {
  if (!b) return { covered: net, vatPayable: ZERO, income: net };
  const vatPayable = b.vat.minus(b.vatWithheld);
  return { covered: b.subtotal.plus(b.vat), vatPayable, income: net.minus(vatPayable) };
}

/** Desglose de una fila de `job_payments` (todo o nada). */
export function breakdownOf(p: {
  subtotal: Prisma.Decimal | null;
  vat: Prisma.Decimal | null;
  isrWithheld: Prisma.Decimal | null;
  vatWithheld: Prisma.Decimal | null;
}): Breakdown | null {
  if (p.subtotal === null || p.vat === null) return null;
  return { subtotal: p.subtotal, vat: p.vat, isrWithheld: p.isrWithheld ?? ZERO, vatWithheld: p.vatWithheld ?? ZERO };
}

export interface ExpectedIn {
  id: string;
  dueDate: Date;
  amount: Prisma.Decimal;
  createdAt?: Date;
}

/** Pendiente de cada cobro esperado: lo cubierto se aplica del más antiguo al más reciente. */
export function allocateExpected<T extends ExpectedIn>(expected: T[], covered: Prisma.Decimal): (T & { remaining: Prisma.Decimal })[] {
  const sorted = [...expected].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime() || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id),
  );
  let left = covered;
  return sorted.map((e) => {
    const used = Prisma.Decimal.min(left, e.amount);
    left = left.minus(used);
    return { ...e, remaining: e.amount.minus(used) };
  });
}

export interface JobTotalsIn {
  agreed: Prisma.Decimal;
  status: 'open' | 'collected' | 'cancelled';
  payments: { net: Prisma.Decimal; breakdown: Breakdown | null }[];
  costs: Prisma.Decimal;
  refunds?: { amount: Prisma.Decimal; income: Prisma.Decimal }[]; // Fase 12-1
}

export interface JobTotals {
  covered: Prisma.Decimal;
  receivable: Prisma.Decimal; // 0 si no está abierto
  received: Prisma.Decimal;
  income: Prisma.Decimal;
  vatPayable: Prisma.Decimal;
  costs: Prisma.Decimal;
  netProfit: Prisma.Decimal;
  refunded: Prisma.Decimal; // Fase 12-1: Σ devuelto (salió de las cuentas)
  refundable: Prisma.Decimal; // recibido − devuelto (solo cobrado)
  refundState: 'none' | 'partial' | 'full';
}

/**
 * Fase 12-1 — cuánto resta del ingreso una devolución: sin factura, el monto; con factura, la parte
 * proporcional (monto × ingreso ÷ recibido, al centavo) y el resto (IVA) es solo un dato. La que
 * completa la devolución total resta exactamente lo que quedaba del ingreso (sin residuos de redondeo).
 */
export function refundIncome(
  amount: Prisma.Decimal,
  t: { received: Prisma.Decimal; incomeGross: Prisma.Decimal; refunded: Prisma.Decimal; refundedIncome: Prisma.Decimal },
): Prisma.Decimal {
  if (t.received.lte(0)) return amount;
  if (amount.equals(t.received.minus(t.refunded))) return Prisma.Decimal.min(amount, t.incomeGross.minus(t.refundedIncome));
  const part = amount.times(t.incomeGross).div(t.received).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return Prisma.Decimal.min(amount, part);
}

export function jobTotals(j: JobTotalsIn): JobTotals {
  let covered = ZERO;
  let received = ZERO;
  let income = ZERO;
  let vatPayable = ZERO;
  for (const p of j.payments) {
    const f = paymentFigures(p.net, p.breakdown);
    covered = covered.plus(f.covered);
    received = received.plus(p.net);
    income = income.plus(f.income);
    vatPayable = vatPayable.plus(f.vatPayable);
  }
  // Fase 12-1: lo devuelto resta del ingreso (y de la ganancia); el estado del trabajo no cambia.
  const refunded = (j.refunds ?? []).reduce((a, r) => a.plus(r.amount), ZERO);
  income = income.minus((j.refunds ?? []).reduce((a, r) => a.plus(r.income), ZERO));
  return {
    covered,
    receivable: j.status === 'open' ? j.agreed.minus(covered) : ZERO,
    received,
    income,
    vatPayable,
    costs: j.costs,
    netProfit: income.minus(j.costs),
    refunded,
    refundable: j.status === 'collected' ? received.minus(refunded) : ZERO,
    refundState: refunded.lte(0) ? 'none' : refunded.gte(received) ? 'full' : 'partial',
  };
}

/** YYYY-MM de una fecha date-only (medianoche UTC de la fecha civil). */
export const ymOf = (d: Date) => d.toISOString().slice(0, 7);
