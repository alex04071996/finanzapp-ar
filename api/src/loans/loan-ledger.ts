import { Prisma, type LoanScheduleRow as RowModel, type PrismaClient } from '@prisma/client';
import { alreadyConfirmed, validationError } from '../common/rejection';
import { dateStr } from '../common/serialize';
import type { AccountsService } from '../debit/accounts/accounts.service';
import { buildSchedule, DEC_ZERO, type ScheduleRow } from './amortization';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — núcleo de préstamos sobre la tx del llamador (sin DI: lo usan el
// servicio de préstamos y el motor de recurrentes al confirmar un pago, sin
// dependencias circulares entre módulos).
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;

/** Saldo pendiente = saldo antes de la primera fila pendiente (0 si no queda ninguna). */
export function outstandingOf(pending: Pick<RowModel, 'balance' | 'principal'>[]): Prisma.Decimal {
  const first = pending[0];
  return first ? first.balance.plus(first.principal) : DEC_ZERO;
}

export async function pendingRows(tx: Tx | Pick<PrismaClient, 'loanScheduleRow'>, loanId: string): Promise<RowModel[]> {
  return tx.loanScheduleRow.findMany({ where: { loanId, paid: false }, orderBy: { number: 'asc' } });
}

/** Saldo pendiente de los préstamos activos del usuario (indicador del Resumen). */
export async function loansOutstanding(prisma: Pick<PrismaClient, 'loanScheduleRow'>, userId: string): Promise<Prisma.Decimal> {
  const rows = await prisma.loanScheduleRow.findMany({
    where: { paid: false, loan: { userId, status: 'active' } },
    orderBy: [{ loanId: 'asc' }, { number: 'asc' }],
    select: { loanId: true, balance: true, principal: true },
    distinct: ['loanId'],
  });
  return rows.reduce((a, r) => a.plus(r.balance).plus(r.principal), DEC_ZERO);
}

/**
 * Pago de la fila con fecha `dueDate` (confirmación de la ocurrencia): movimiento
 * `loan_payment` por el total (PF1), desglose en `loan_payments`, fila pagada y,
 * si era la última, préstamo liquidado. Fila ya pagada → 409 ALREADY_CONFIRMED.
 */
export async function registerLoanPayment(
  tx: Tx,
  accounts: AccountsService,
  input: { userId: string; loanId: string; accountId: string; dueDate: Date; date: Date; occurrenceId: string },
): Promise<{ amount: Prisma.Decimal }> {
  // H-1: mismo candado que `prepay` (loans.service.ts) sobre el préstamo —
  // un abono programado (recurrente) y un prepago manual no pueden pisarse.
  await tx.$queryRaw`SELECT id FROM loans WHERE id = ${input.loanId} FOR UPDATE`;
  const loan = await tx.loan.findFirstOrThrow({ where: { id: input.loanId, userId: input.userId } });
  const row = await tx.loanScheduleRow.findUnique({ where: { loanId_dueDate: { loanId: loan.id, dueDate: input.dueDate } } });
  if (!row) throw validationError(`El préstamo no tiene un pago el ${dateStr(input.dueDate)}`);
  if (row.paid) throw alreadyConfirmed();
  const total = await tx.loanScheduleRow.count({ where: { loanId: loan.id } });
  const mov = await accounts.applyLoanMovementInTx(
    tx, input.userId, input.accountId, row.payment, `Pago ${row.number}/${total}: ${loan.lender}`.slice(0, 255), input.date, 'out', input.occurrenceId,
  );
  await tx.loanPayment.create({
    data: {
      userId: input.userId, loanId: loan.id, scheduleRowId: row.id, date: input.date, amount: row.payment, principal: row.principal,
      interest: row.interest, vat: row.vat, debitTransactionId: mov.transactionId, operationId: mov.operationId, recurringOccurrenceId: input.occurrenceId,
    },
  });
  await tx.loanScheduleRow.update({ where: { id: row.id }, data: { paid: true } });
  if ((await tx.loanScheduleRow.count({ where: { loanId: loan.id, paid: false } })) === 0) {
    await tx.loan.update({ where: { id: loan.id }, data: { status: 'paid_off', paidOffAt: new Date() } });
  }
  return { amount: row.payment };
}

/**
 * Regenera SOLO lo pendiente desde `balance` (las filas pagadas no se tocan):
 * mismas fechas a partir de la primera pendiente y numeración continua. Con
 * `payment` conserva la cuota (cambia el plazo); con `n`, la recalcula.
 */
export function regenerate(
  loan: { annualRate: Prisma.Decimal; frequency: 'monthly' | 'semimonthly'; vatOnInterest: boolean },
  firstPending: Pick<RowModel, 'number' | 'dueDate'>,
  balance: Prisma.Decimal,
  how: { payment: Prisma.Decimal } | { n: number },
): ScheduleRow[] {
  if (balance.lte(0)) return [];
  try {
    return buildSchedule({
      balance,
      annualRate: loan.annualRate,
      frequency: loan.frequency,
      vat: loan.vatOnInterest,
      firstDate: firstPending.dueDate,
      startNumber: firstPending.number,
      ...how,
    });
  } catch (e) {
    throw validationError(e instanceof Error ? e.message : 'No se pudo regenerar la tabla');
  }
}

/** Reemplaza las filas pendientes por `rows` y ajusta el fin de la plantilla de pago. */
export async function replacePending(tx: Tx, loanId: string, rows: ScheduleRow[]): Promise<void> {
  await tx.loanScheduleRow.deleteMany({ where: { loanId, paid: false } });
  if (rows.length) {
    await tx.loanScheduleRow.createMany({
      data: rows.map((r) => ({ loanId, number: r.number, dueDate: r.dueDate, payment: r.payment, principal: r.principal, interest: r.interest, vat: r.vat, balance: r.balance })),
    });
  }
  const last = await tx.loanScheduleRow.findFirst({ where: { loanId }, orderBy: { number: 'desc' } });
  const current = rows[0]?.payment ?? null;
  // Liquidar por completo un préstamo SIN abonos previos borra aquí la ÚNICA
  // fila que quedaba (todas pendientes) sin dejar ninguna paga atrás: `last`
  // sale null. La plantilla es `endType: 'count'` (loans.service.ts:229), cuyo
  // CHECK exige `max_occurrences >= 1` — 0 truena con PrismaClientUnknownRequestError.
  // Se usa 1 como mínimo válido; no afecta ningún otro caso (ahí `last` nunca es null).
  await tx.recurringTemplate.updateMany({
    where: { loanId, archivedAt: null },
    data: { maxOccurrences: last?.number ?? 1, ...(current ? { amount: current } : {}) },
  });
  if (!rows.length) {
    await tx.loan.update({ where: { id: loanId }, data: { status: 'paid_off', paidOffAt: new Date() } });
    await tx.recurringTemplate.updateMany({ where: { loanId, archivedAt: null }, data: { status: 'paused', pausedReason: 'Préstamo liquidado' } });
  }
}
