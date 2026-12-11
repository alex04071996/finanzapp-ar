import { Injectable } from '@nestjs/common';
import { DebitTxType, PeriodStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { ReverseMovementResponse } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import type { IdempotencyScope } from '../common/idempotency/idempotency.service';
import { civilToday } from '../common/timezone';
import { dateStr, money } from '../common/serialize';
import {
  accountArchived,
  alreadyReversed,
  cardArchived,
  notFound,
  notReversible,
  periodClosed,
} from '../common/rejection';
import {
  LOCK_ACCOUNT_ARCHIVED,
  LOCK_CARD_ARCHIVED,
  LOCK_REV_CLOSED_CYCLE,
  LOCK_REV_CLOSED_PERIOD,
  LOCK_REV_LEGACY_PAYMENT,
  LOCK_REV_LEGACY_TRANSFER,
} from './feed-sql';

type Tx = Prisma.TransactionClient;
type Row = Prisma.DebitTransactionGetPayload<{ include: { account: true } }>;

const OUT_FIRST: ReadonlySet<DebitTxType> = new Set([DebitTxType.transfer_out, DebitTxType.credit_payment]);
const TRANSFER: ReadonlySet<DebitTxType> = new Set([DebitTxType.transfer_out, DebitTxType.transfer_in]);
export const MSG_NOT_REVERSAL_KIND = 'Solo se anulan pagos de tarjeta y traspasos';
export const MSG_IS_REVERSAL = 'Es una anulación: no se anula (registra la operación de nuevo si hace falta)';

// Fila principal de una operación: el MISMO criterio que MAIN_FIRST del feed (salida primero, luego la
// cuenta principal, luego la más antigua). La anulación apunta a ella (reversal_of).
export function mainRow<T extends { type: DebitTxType; account: { parentId: string | null }; createdAt: Date; id: string }>(rows: T[]): T {
  return [...rows].sort(
    (a, b) =>
      Number(OUT_FIRST.has(b.type)) - Number(OUT_FIRST.has(a.type)) ||
      Number(b.account.parentId === null) - Number(a.account.parentId === null) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0]!;
}

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — ANULAR un pago de tarjeta o un traspaso registrado por error: operación INVERSA
// ligada (reversal_of → fila principal de la original), fechada hoy; la original nunca se borra.
// Solo dentro del periodo abierto (regla de la 3c): corte mensual cerrado o pago de un ciclo ya
// cerrado → rechazo con el camino para corregirlo. Una operación anulada (o una anulación) no se
// anula. Las reglas se replican en el feed (reversible / reversal_block, mismo orden de motivos).
//  - Pago: baja `total_paid` de cada ciclo según su reparto (credit_payment_allocations) → la
//    deuda vuelve a como estaba; el dinero regresa EXACTO a las cuentas de las que salió.
//  - Traspaso: lo que entró al destino vuelve a salir con PF1 y regresa exacto al origen.
// Ni ingreso ni gasto: no cambia Estadísticas, presupuesto ni la liquidez neta.
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class MovementReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly cycles: CyclesService,
  ) {}

  async reverse(userId: string, id: string, idem?: IdempotencyScope, now: Date = new Date()): Promise<ReverseMovementResponse> {
    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      const found = await tx.debitTransaction.findFirst({ where: { id, userId } });
      if (!found) throw notFound('Movimiento no encontrado');
      if (!found.operationId) {
        if (found.type === DebitTxType.credit_payment) throw notReversible(LOCK_REV_LEGACY_PAYMENT);
        if (TRANSFER.has(found.type)) throw notReversible(LOCK_REV_LEGACY_TRANSFER);
        throw notReversible(found.reversalOf ? MSG_IS_REVERSAL : MSG_NOT_REVERSAL_KIND);
      }
      // Bloquea la operación: dos anulaciones simultáneas se serializan (la segunda ve la primera).
      await tx.$queryRaw`SELECT id FROM debit_transactions WHERE user_id = ${userId} AND operation_id = ${found.operationId}::uuid FOR UPDATE`;
      const rows: Row[] = await tx.debitTransaction.findMany({
        where: { userId, operationId: found.operationId },
        include: { account: true },
      });
      const main = mainRow(rows);
      const kind = await this.check(tx, userId, rows, main);
      const today = civilToday(now);
      const operationId = randomUUID();
      const description = `Anulación: ${main.description}`.slice(0, 255);
      const total = rows
        .filter((r) => (kind.kind === 'card_payment' ? true : r.type === DebitTxType.transfer_out))
        .reduce((a, r) => a.plus(r.amount), new Prisma.Decimal(0));

      if (kind.kind === 'card_payment') {
        const a = kind.allocation;
        if (a.appliedPrevious.greaterThan(0) && a.previousCycleId) {
          await tx.creditCycle.update({ where: { id: a.previousCycleId }, data: { totalPaid: { decrement: a.appliedPrevious } } });
        }
        if (a.appliedCurrent.greaterThan(0)) {
          await tx.creditCycle.update({ where: { id: a.currentCycleId }, data: { totalPaid: { decrement: a.appliedCurrent } } });
        }
        // El dinero regresa exacto a cada cuenta de la que salió (sub-apartado y principal).
        for (const r of rows) {
          await tx.debitAccount.update({ where: { id: r.accountId }, data: { currentBalance: { increment: r.amount } } });
          await tx.debitTransaction.create({
            data: {
              accountId: r.accountId, userId, type: DebitTxType.credit_payment_reversal, amount: r.amount, description,
              transactionDate: today, operationId, creditCardId: a.cardId, reversalOf: main.id,
            },
          });
        }
        const b = await this.cycles.computeCardBalances(a.cardId, tx);
        const paid: ReverseMovementResponse = {
          kind: 'card_payment',
          original_operation_id: found.operationId,
          reversal_operation_id: operationId,
          date: dateStr(today)!,
          amount: money(total),
          card: {
            id: a.cardId,
            name: kind.cardName,
            deuda_ciclo_anterior: money(b.prevDebt),
            deuda_ciclo_actual: money(b.currentDebt),
            deuda_total: money(b.totalDebt),
          },
        };
        await idem?.commit(tx, paid);
        return paid;
      }

      // Traspaso: sale del destino (PF1) y regresa exacto al origen.
      const outs = rows.filter((r) => r.type === DebitTxType.transfer_out);
      const ins = rows.filter((r) => r.type === DebitTxType.transfer_in);
      const fromId = outs[0]!.account.parentId ?? outs[0]!.accountId;
      const toId = ins[0]!.account.parentId ?? ins[0]!.accountId;
      const legs = await this.accounts.withdrawLegsInTx(tx, userId, toId, total);
      for (const l of legs) {
        await tx.debitTransaction.create({
          data: {
            accountId: l.accountId, userId, type: DebitTxType.transfer_out, amount: l.amount, description,
            transactionDate: today, transferCounterpartId: fromId, operationId, reversalOf: main.id,
          },
        });
      }
      for (const r of outs) {
        await tx.debitAccount.update({ where: { id: r.accountId }, data: { currentBalance: { increment: r.amount } } });
        await tx.debitTransaction.create({
          data: {
            accountId: r.accountId, userId, type: DebitTxType.transfer_in, amount: r.amount, description,
            transactionDate: today, transferCounterpartId: toId, operationId, reversalOf: main.id,
          },
        });
      }
      const body: ReverseMovementResponse = {
        kind: 'transfer',
        original_operation_id: found.operationId,
        reversal_operation_id: operationId,
        date: dateStr(today)!,
        amount: money(total),
        card: null,
      };
      await idem?.commit(tx, body);
      return body;
    });
  }

  // Motivos, en el MISMO orden que el feed (feed-sql.ts): rol → tipo → anterior a v1.25.0 → corte
  // cerrado → ciclo cerrado → cuenta archivada → tarjeta archivada.
  private async check(
    tx: Tx,
    userId: string,
    rows: Row[],
    main: Row,
  ): Promise<
    | { kind: 'card_payment'; allocation: Prisma.CreditPaymentAllocationGetPayload<object>; cardName: string }
    | { kind: 'transfer' }
  > {
    if (rows.some((r) => r.reversalOf)) throw notReversible(MSG_IS_REVERSAL);
    const isPayment = rows.every((r) => r.type === DebitTxType.credit_payment);
    const isTransfer =
      rows.every((r) => TRANSFER.has(r.type)) &&
      rows.some((r) => r.type === DebitTxType.transfer_out) &&
      rows.some((r) => r.type === DebitTxType.transfer_in);
    if (!isPayment && !isTransfer) throw notReversible(MSG_NOT_REVERSAL_KIND);
    const reversed = await tx.debitTransaction.findFirst({ where: { reversalOf: { in: rows.map((r) => r.id) } }, select: { id: true } });
    if (reversed) throw alreadyReversed();
    const allocation = isPayment
      ? await tx.creditPaymentAllocation.findUnique({ where: { operationId: main.operationId! } })
      : null;
    if (isPayment && !allocation) throw notReversible(LOCK_REV_LEGACY_PAYMENT);
    const closed = await tx.monthlyPeriod.findFirst({
      where: { userId, status: PeriodStatus.closed, startDate: { lte: main.transactionDate }, endDate: { gte: main.transactionDate } },
      select: { id: true },
    });
    if (closed) throw periodClosed(LOCK_REV_CLOSED_PERIOD);
    if (allocation) {
      const cycle = await tx.creditCycle.findUniqueOrThrow({ where: { id: allocation.currentCycleId } });
      if (cycle.status !== 'open') throw notReversible(LOCK_REV_CLOSED_CYCLE);
    }
    if (rows.some((r) => r.account.archivedAt)) throw accountArchived(LOCK_ACCOUNT_ARCHIVED);
    if (allocation) {
      const card = await tx.creditCard.findUniqueOrThrow({ where: { id: allocation.cardId } });
      if (card.archivedAt) throw cardArchived(LOCK_CARD_ARCHIVED);
      return { kind: 'card_payment', allocation, cardName: card.name };
    }
    return { kind: 'transfer' };
  }
}
