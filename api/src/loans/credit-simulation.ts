import { Prisma } from '@prisma/client';
import type { CreditSimulationResponse, LoanFrequency } from '@finanzapp/contracts';
import { dateStr } from '../common/serialize';
import { dateOnly } from '../common/timezone';
import { buildSchedule, totals, type ScheduleRow } from './amortization';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — simulador de crédito con intereses (PURO; motor de la 9-1). Precio
// − enganche = monto financiado; tabla con cuota total fija (IVA opcional). No
// persiste nada: lo usan las compras planificadas y el "¿y si…?" de la proyección.
// ─────────────────────────────────────────────────────────────────────────

const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

/** Primer pago por omisión: día 15 del mes siguiente a `month` (YYYY-MM). */
export function defaultFirstPayment(month: string): Date {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)); // 1–12; dateOnly usa meses 0–11, así que `m` ya es el siguiente
  return m === 12 ? dateOnly(y + 1, 0, 15) : dateOnly(y, m, 15);
}

export function simulateCredit(input: {
  price: Prisma.Decimal;
  down: Prisma.Decimal;
  annualRate: Prisma.Decimal.Value;
  n: number;
  frequency: LoanFrequency;
  vat: boolean;
  firstDate: Date;
}): { rows: ScheduleRow[]; result: CreditSimulationResponse } {
  if (input.down.lt(0)) throw new Error('El enganche no puede ser negativo');
  const financed = input.price.minus(input.down);
  if (financed.lte(0)) throw new Error('El enganche debe ser menor al precio');
  const rows = buildSchedule({ balance: financed, annualRate: input.annualRate, frequency: input.frequency, vat: input.vat, firstDate: input.firstDate, n: input.n });
  const t = totals(rows);
  const paid = input.down.plus(t.paid);
  return {
    rows,
    result: {
      price: money(input.price),
      down_payment: money(input.down),
      financed: money(financed),
      payment: money(rows[0]!.payment),
      last_payment: money(rows[rows.length - 1]!.payment),
      payments: rows.length,
      first_due: dateStr(rows[0]!.dueDate),
      last_due: dateStr(rows[rows.length - 1]!.dueDate),
      total_interest: money(t.interest),
      total_vat: money(t.vat),
      total_paid: money(paid),
      extra_cost: money(paid.minus(input.price)),
    },
  };
}
