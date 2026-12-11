import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DebitTransaction, DebitTxType, PeriodStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { IdempotencyScope } from '../../common/idempotency/idempotency.service';
import { accountArchived, jobPaymentLocked, validationError } from '../../common/rejection';
import { parseCivilDateOnly } from '../../common/timezone';
import { serializeTransaction } from '../debit.serializers';
import { debitCategoryData, type DebitCategoryData } from '../../common/debit-category';
import { ARCHIVED_MESSAGE, AccountsService } from '../accounts/accounts.service';
import { resolvePropertyLink } from '../../common/property-link';
import { resolveJobLink } from '../../common/job-link';
import { CreateDebitTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

// Solo deposit/expense son editables/eliminables por el usuario; el resto
// (interest, credit_payment, transfer_in/out) son movimientos del sistema.
const EDITABLE_TYPES: DebitTxType[] = [
  DebitTxType.deposit,
  DebitTxType.expense,
];

// Fix H1: une las filas de una misma operación (dentro de la cuenta y su
// sub-apartado) en UNA sola: monto total, id de la fila de la cuenta principal.
// Así el móvil ve un gasto/depósito dividido como antes (un movimiento).
export function mergeOperations(rows: DebitTransaction[], principalId: string): DebitTransaction[] {
  const out: DebitTransaction[] = [];
  const byOp = new Map<string, DebitTransaction>();
  for (const r of rows) {
    if (!r.operationId) {
      out.push(r);
      continue;
    }
    const prev = byOp.get(r.operationId);
    if (!prev) {
      const copy = { ...r };
      byOp.set(r.operationId, copy);
      out.push(copy);
      continue;
    }
    prev.amount = prev.amount.plus(r.amount);
    if (r.accountId === principalId && prev.accountId !== principalId) {
      prev.id = r.id;
      prev.accountId = r.accountId;
    }
  }
  return out;
}

function parseDate(value: string): Date {
  try {
    return parseCivilDateOnly(value);
  } catch (e) {
    throw validationError((e as Error).message);
  }
}

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  // Fase 6-1: abre aquí la tx (depósito/gasto sobre ella) para registrar la
  // Idempotency-Key (`idem`, opcional) junto con el movimiento.
  // Fase 8a-1: `recurringOccurrenceId` vincula el movimiento (todas sus filas) a su ocurrencia.
  // Fase 10a-2: `rent` liga la renta confirmada (depósito) a su inmueble y contrato.
  async create(
    userId: string,
    dto: CreateDebitTransactionDto,
    idem?: IdempotencyScope,
    recurringOccurrenceId?: string,
    rent?: { propertyId: string; rentalContractId: string },
  ) {
    const amount = new Prisma.Decimal(dto.amount);
    const date = parseDate(dto.transaction_date);
    const cat = debitCategoryData(dto.type, dto.category); // Fase 7a-1 (400 si no corresponde)
    if (dto.property_id && dto.type !== DebitTxType.expense) throw validationError('Solo un gasto se liga a un inmueble');
    if (dto.job_id && dto.type !== DebitTxType.expense) throw validationError('Solo un gasto se liga a un trabajo como costo');

    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      let body;
      if (dto.type === DebitTxType.deposit) {
        const result = await this.accounts.applyDepositInTx(tx, userId, dto.account_id, amount, dto.description, date, cat, recurringOccurrenceId ?? null, rent ?? {});
        body = {
          ...serializeTransaction(result.transaction),
          ...(result.subAccountCreated
            ? { sub_account_created: true, sub_account_id: result.subAccountId }
            : {}),
          ...(result.splitDeposit ? { split_deposit: true } : {}),
        };
      } else {
        const propertyId = await resolvePropertyLink(tx, userId, dto.property_id); // Fase 10a-2
        const jobId = await resolveJobLink(tx, userId, dto.job_id); // Fase 11-1
        const result = await this.accounts.applyExpenseInTx(tx, userId, dto.account_id, amount, dto.description, date, cat, recurringOccurrenceId ?? null, { propertyId, jobId });
        body = {
          ...serializeTransaction(result.transaction),
          ...(result.subDeleted ? { sub_account_deleted: true } : {}),
        };
      }
      await idem?.commit(tx, body);
      return body;
    });
  }

  async findMany(
    userId: string,
    accountId: string,
    opts: {
      dateFrom?: string;
      dateTo?: string;
      type?: DebitTxType;
      limit: number;
      offset: number;
    },
  ) {
    if (!accountId) {
      throw new BadRequestException('accountId es requerido');
    }
    const account = await this.prisma.debitAccount.findFirst({
      where: { id: accountId, userId, isSubAccount: false },
      include: { children: { where: { isSubAccount: true }, select: { id: true } } },
    });
    if (!account) {
      throw new NotFoundException('Cuenta no encontrada');
    }

    // Agrupa las transacciones del principal y de su sub-apartado.
    const accountIds = [account.id, ...account.children.map((c) => c.id)];

    // TRANSFER_IN/OUT son internas (auditoría): nunca se listan al usuario.
    const EXCLUDED: DebitTxType[] = [
      DebitTxType.transfer_in,
      DebitTxType.transfer_out,
    ];

    const where: Prisma.DebitTransactionWhereInput = {
      accountId: { in: accountIds },
    };
    if (opts.type) {
      if (EXCLUDED.includes(opts.type)) {
        return { total: 0, limit: opts.limit, offset: opts.offset, items: [] };
      }
      where.type = opts.type;
    } else {
      where.type = { notIn: EXCLUDED };
    }
    if (opts.dateFrom || opts.dateTo) {
      where.transactionDate = {};
      if (opts.dateFrom) where.transactionDate.gte = parseDate(opts.dateFrom);
      if (opts.dateTo) where.transactionDate.lte = parseDate(opts.dateTo);
    }

    // Fix H1: se unen las filas de cada operación ANTES de paginar (el volumen
    // por cuenta es pequeño), para que total/limit/offset cuenten movimientos.
    const all = await this.prisma.debitTransaction.findMany({
      where,
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    const merged = mergeOperations(all, account.id);

    return {
      total: merged.length,
      limit: opts.limit,
      offset: opts.offset,
      items: merged.slice(opts.offset, opts.offset + opts.limit).map(serializeTransaction),
    };
  }

  // Carga un movimiento del usuario y valida que sea editable (deposit/expense,
  // cuenta no archivada y fuera de un periodo mensual cerrado). Lanza 404/403/409.
  // Fase 3c-1: estas reglas se replican en SQL (editable/lock_reason del feed,
  // movements/feed-sql.ts); la prueba de consistencia las compara.
  private async loadEditable(userId: string, id: string) {
    const found = await this.prisma.debitTransaction.findFirst({
      where: { id, userId },
      include: { account: { select: { archivedAt: true } } },
    });
    if (!found) {
      throw new NotFoundException('Movimiento no encontrado');
    }
    const { account, ...tx } = found;
    if (!EDITABLE_TYPES.includes(tx.type)) {
      throw new ForbiddenException(
        'Solo se pueden modificar movimientos de tipo depósito o gasto',
      );
    }
    // Periodo mensual cerrado que cubra la fecha del movimiento → bloqueado.
    const closed = await this.prisma.monthlyPeriod.findFirst({
      where: {
        userId,
        status: PeriodStatus.closed,
        startDate: { lte: tx.transactionDate },
        endDate: { gte: tx.transactionDate },
      },
    });
    if (closed) {
      throw new ForbiddenException('Movimiento de periodo cerrado');
    }
    // Fase 3c-1: operar con una cuenta archivada → 409 (como crédito y PF1).
    if (account.archivedAt) {
      throw accountArchived(ARCHIVED_MESSAGE);
    }
    // Fase 11-1: el cobro de un trabajo se corrige desde el trabajo (su desglose y el
    // estado del trabajo dependen del monto). La categoría sí: PATCH …/category.
    if (tx.jobPaymentId) throw jobPaymentLocked();
    return tx;
  }

  // Filas de la operación de un movimiento (Fix H1), con su cuenta.
  private async operationRows(userId: string, operationId: string) {
    return this.prisma.debitTransaction.findMany({
      where: { userId, operationId },
      include: { account: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async update(userId: string, id: string, dto: UpdateTransactionDto) {
    const tx = await this.loadEditable(userId, id);
    // Fase 7a-1: categoría nueva (validada contra el tipo) o la actual.
    const cat: DebitCategoryData =
      dto.category !== undefined
        ? debitCategoryData(tx.type, dto.category)
        : { category: tx.category, incomeCategory: tx.incomeCategory };
    // Fase 10a-2: inmueble del gasto (validado) y vínculos de una renta, que se conservan al re-enrutar.
    if (dto.property_id !== undefined && tx.type !== DebitTxType.expense) throw validationError('Solo un gasto se liga a un inmueble');
    const propertyId = await resolvePropertyLink(this.prisma, userId, dto.property_id, tx.propertyId);
    // Fase 11-1: costo ligado a un trabajo (solo gastos); se conserva al re-enrutar.
    if (dto.job_id !== undefined && tx.type !== DebitTxType.expense) throw validationError('Solo un gasto se liga a un trabajo como costo');
    const jobId = await resolveJobLink(this.prisma, userId, dto.job_id, tx.jobId);
    const links = { propertyId, rentalContractId: tx.rentalContractId, jobId };

    // Fix H1 — movimiento que pertenece a una operación (p. ej. gasto que drenó
    // el sub-apartado y el principal): la operación es la unidad.
    if (tx.operationId) {
      const rows = await this.operationRows(userId, tx.operationId);
      const principalId = rows[0]!.account.isSubAccount ? rows[0]!.account.parentId! : rows[0]!.accountId;
      const currentTotal = rows.reduce((acc, r) => acc.plus(r.amount), new Prisma.Decimal(0));
      const newAmount = dto.amount !== undefined ? new Prisma.Decimal(dto.amount) : currentTotal;
      const newDate = dto.transaction_date !== undefined ? parseDate(dto.transaction_date) : tx.transactionDate;
      const newDescription = dto.description !== undefined ? dto.description : tx.description;

      const result = await this.prisma.$transaction(async (prisma) => {
        if (newAmount.equals(currentTotal)) {
          // Solo descripción/fecha → se aplica a todas las filas.
          await prisma.debitTransaction.updateMany({
            where: { userId, operationId: tx.operationId },
            data: { description: newDescription, transactionDate: newDate, ...cat, ...links },
          });
          const fresh = await prisma.debitTransaction.findMany({ where: { userId, operationId: tx.operationId } });
          return mergeOperations(fresh, principalId)[0]!;
        }
        // Monto distinto → revertir todas las partes y volver a enrutar (PF1/tope).
        await this.accounts.revertOperationRows(prisma, rows);
        const row = await this.accounts.reapplyOperation(
          prisma, userId, principalId, tx.type, newAmount, newDescription, newDate, tx.operationId!, cat,
          tx.recurringOccurrenceId, // Fase 8a-1: el vínculo recurrente se conserva al re-enrutar
        );
        // Fase 10a-2: inmueble y contrato en todas las filas nuevas de la operación.
        await prisma.debitTransaction.updateMany({ where: { userId, operationId: tx.operationId }, data: links });
        return { ...row, ...links };
      });
      return serializeTransaction(result);
    }

    const newAmount =
      dto.amount !== undefined ? new Prisma.Decimal(dto.amount) : tx.amount;
    const newDate =
      dto.transaction_date !== undefined
        ? parseDate(dto.transaction_date)
        : tx.transactionDate;
    const newDescription =
      dto.description !== undefined ? dto.description : tx.description;

    // Si el monto cambió, ajustar el saldo de la cuenta por el delta.
    // deposit: balance += delta · expense: balance -= delta.
    const delta = newAmount.minus(tx.amount);
    const signedDelta =
      tx.type === DebitTxType.deposit ? delta : delta.negated();

    const updated = await this.prisma.$transaction(async (prisma) => {
      const row = await prisma.debitTransaction.update({
        where: { id },
        data: {
          amount: newAmount,
          description: newDescription,
          transactionDate: newDate,
          ...cat,
          ...links,
        },
      });
      if (!signedDelta.isZero()) {
        await prisma.debitAccount.update({
          where: { id: tx.accountId },
          data: { currentBalance: { increment: signedDelta } },
        });
      }
      return row;
    });

    return serializeTransaction(updated);
  }

  async remove(userId: string, id: string) {
    const tx = await this.loadEditable(userId, id);

    // Fix H1 — movimiento de una operación: se revierten y eliminan TODAS sus
    // partes (409 si una cuenta quedaría en negativo).
    if (tx.operationId) {
      const rows = await this.operationRows(userId, tx.operationId);
      await this.prisma.$transaction((prisma) => this.accounts.revertOperationRows(prisma, rows));
      return { message: 'Movimiento eliminado correctamente' };
    }

    // Revertir el saldo: deposit eliminado resta su monto; expense lo suma.
    const signedRevert =
      tx.type === DebitTxType.deposit ? tx.amount.negated() : tx.amount;

    await this.prisma.$transaction(async (prisma) => {
      await prisma.debitAccount.update({
        where: { id: tx.accountId },
        data: { currentBalance: { increment: signedRevert } },
      });
      await prisma.debitTransaction.delete({ where: { id } });
    });

    return { message: 'Movimiento eliminado correctamente' };
  }
}
