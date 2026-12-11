import { DebitTxType, Prisma } from '@prisma/client';
import { addDays, civilDayStartInstant as zoneDayStart } from '../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Reconstrucción del SALDO DE CIERRE diario por cuenta de débito (Fase 3b).
// Función PURA (sin BD): la usan el catch-up del job diario (días faltantes,
// source=late) y el backfill único (source=reconstructed).
//
// Misma fórmula que el backfill mensual (Fix P1), aplicada al cierre del día D
// (= foto de las 00:01 del día D+1, antes de los intereses de 00:05):
//
//   cierre(cuenta, D) = current_balance
//       − Σ movimientos firmados con transaction_date > D
//       − Σ monthly_reconciliation.difference con created_at ≥ inicio civil
//         (hora de la instancia) del día D+1
//
// Se resta la diferencia de conciliación porque el cierre de periodo inyecta ese
// salto al saldo SIN generar transacción. Una cuenta no tiene cierre antes de su
// fecha civil de creación. Las cuentas borradas no se pueden reconstruir (sus
// transacciones se borraron en cascada).
// ─────────────────────────────────────────────────────────────────────────

const ZERO = new Prisma.Decimal(0);

export const PLUS_TYPES: ReadonlySet<DebitTxType> = new Set([
  DebitTxType.deposit,
  DebitTxType.interest,
  DebitTxType.transfer_in,
  DebitTxType.loan_disbursement, // Fase 9-1
  DebitTxType.loan_collection, // Fase 9-2
  DebitTxType.term_close, // Fase 10a-1
  DebitTxType.property_sale, // Fase 10a-2
  DebitTxType.security_deposit_in,
  DebitTxType.broker_withdrawal, // Fase 10b
  DebitTxType.credit_payment_reversal, // Fase 12-1
]);
export const MINUS_TYPES: ReadonlySet<DebitTxType> = new Set([
  DebitTxType.expense,
  DebitTxType.transfer_out,
  DebitTxType.credit_payment,
  DebitTxType.loan_payment, // Fase 9-1
  DebitTxType.loan_given, // Fase 9-2
  DebitTxType.term_open, // Fase 10a-1
  DebitTxType.property_purchase, // Fase 10a-2
  DebitTxType.security_deposit_out,
  DebitTxType.broker_deposit, // Fase 10b
  DebitTxType.job_refund, // Fase 12-1
]);

export interface ReconAccount {
  id: string;
  name: string;
  parentId: string | null;
  currentBalance: Prisma.Decimal;
  createdDay: Date; // fecha civil (date-only) de creación
}

export interface ReconMovement {
  accountId: string;
  date: Date; // date-only
  type: DebitTxType;
  amount: Prisma.Decimal;
}

export interface ReconDifference {
  accountId: string;
  createdAt: Date; // instante real
  difference: Prisma.Decimal;
}

export interface DayClose {
  date: Date; // date-only
  accounts: { accountId: string; name: string; parentId: string | null; balance: Prisma.Decimal }[];
  total: Prisma.Decimal; // Σ de todas las cuentas existentes ese día
}

export function signedAmount(type: DebitTxType, amount: Prisma.Decimal): Prisma.Decimal {
  if (PLUS_TYPES.has(type)) return amount;
  if (MINUS_TYPES.has(type)) return amount.neg();
  return ZERO;
}

// Inicio del día civil (00:00 en la zona de la instancia) de una fecha date-only, como instante UTC.
export function civilDayStartInstant(day: Date): Date {
  return zoneDayStart(day);
}

export function reconstructDailyCloses(
  accounts: ReconAccount[],
  movements: ReconMovement[],
  differences: ReconDifference[],
  days: Date[],
): DayClose[] {
  const byAccountMov = new Map<string, ReconMovement[]>();
  for (const m of movements) {
    const list = byAccountMov.get(m.accountId) ?? [];
    list.push(m);
    byAccountMov.set(m.accountId, list);
  }
  const byAccountDiff = new Map<string, ReconDifference[]>();
  for (const d of differences) {
    const list = byAccountDiff.get(d.accountId) ?? [];
    list.push(d);
    byAccountDiff.set(d.accountId, list);
  }

  return days.map((day) => {
    const nextDayStart = civilDayStartInstant(addDays(day, 1));
    let total = ZERO;
    const rows: DayClose['accounts'] = [];
    for (const acc of accounts) {
      if (acc.createdDay.getTime() > day.getTime()) continue; // aún no existía
      let later = ZERO;
      for (const m of byAccountMov.get(acc.id) ?? []) {
        if (m.date.getTime() > day.getTime()) later = later.plus(signedAmount(m.type, m.amount));
      }
      let diffs = ZERO;
      for (const d of byAccountDiff.get(acc.id) ?? []) {
        if (d.createdAt.getTime() >= nextDayStart.getTime()) diffs = diffs.plus(d.difference);
      }
      const balance = acc.currentBalance.minus(later).minus(diffs);
      rows.push({ accountId: acc.id, name: acc.name, parentId: acc.parentId, balance });
      total = total.plus(balance);
    }
    return { date: day, accounts: rows, total };
  });
}

// Días consecutivos [from, to] (date-only, inclusivos).
export function dayRange(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let d = from; d.getTime() <= to.getTime(); d = addDays(d, 1)) out.push(d);
  return out;
}
