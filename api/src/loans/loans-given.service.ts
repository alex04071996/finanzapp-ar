import { Injectable } from '@nestjs/common';
import { DebitTxType, Prisma, type PrismaClient } from '@prisma/client';
import type {
  CancelLoanGivenRequest,
  CollectLoanGivenRequest,
  CreateLoanCollectionRequest,
  CreateLoanGivenRequest,
  LoanGiven,
  LoansGivenResponse,
  UpdateLoanGivenRequest,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { accountArchived, notFound, validationError } from '../common/rejection';
import { DEC_ZERO, dec } from './amortization';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — préstamos OTORGADOS. Salida `loan_given` (PF1) y cobros
// `loan_collection` (ruta del depósito): NO son gasto ni ingreso. El cobro que
// llega a 0 lo cierra (cobrado); cancelar guarda el pendiente como no recuperado,
// sin movimiento. Nunca se borra. Reglas en ARCHITECTURE §4.
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const GIVEN_TYPES = { in: DebitTxType.loan_collection, out: DebitTxType.loan_given };
const ACCOUNT = { select: { id: true, name: true, archivedAt: true } } as const;
const INCLUDE = {
  account: ACCOUNT,
  collections: { orderBy: [{ date: 'desc' as const }, { createdAt: 'desc' as const }], include: { account: ACCOUNT } },
};
type Row = Prisma.LoanGivenGetPayload<{ include: typeof INCLUDE }>;

const ref = (a: { id: string; name: string; archivedAt: Date | null }) => ({ id: a.id, name: a.name, archived: a.archivedAt !== null });
const collectedOf = (cs: { amount: Prisma.Decimal }[]) => cs.reduce((a, c) => a.plus(c.amount), DEC_ZERO);

/** "Por cobrar" de los activos (indicador del Resumen). */
export async function loansReceivable(prisma: Pick<PrismaClient, 'loanGiven'>, userId: string): Promise<Prisma.Decimal> {
  const rows = await prisma.loanGiven.findMany({ where: { userId, status: 'active' }, select: { principal: true, collections: { select: { amount: true } } } });
  return rows.reduce((a, r) => a.plus(r.principal.minus(collectedOf(r.collections))), DEC_ZERO);
}

@Injectable()
export class LoansGivenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  private serialize(l: Row): LoanGiven {
    const collected = collectedOf(l.collections);
    return {
      id: l.id,
      borrower: l.borrower,
      principal: money(l.principal),
      date: dateStr(l.date),
      account: ref(l.account),
      note: l.note,
      status: l.status,
      collected: money(collected),
      outstanding: money(l.status === 'active' ? l.principal.minus(collected) : DEC_ZERO),
      written_off: l.writtenOff ? money(l.writtenOff) : null,
      collected_at: isoStr(l.collectedAt),
      cancelled_at: isoStr(l.cancelledAt),
      created_at: isoStr(l.createdAt),
      collections: l.collections.map((c) => ({ id: c.id, date: dateStr(c.date), amount: money(c.amount), account: ref(c.account) })),
    };
  }

  async list(userId: string): Promise<LoansGivenResponse> {
    const rows = await this.prisma.loanGiven.findMany({ where: { userId }, include: INCLUDE, orderBy: [{ status: 'asc' }, { date: 'desc' }, { createdAt: 'desc' }] });
    const items = rows.map((r) => this.serialize(r));
    const active = items.filter((i) => i.status === 'active');
    return { items, totals: { receivable: money(active.reduce((a, i) => a.plus(i.outstanding), DEC_ZERO)), active_count: active.length } };
  }

  async detail(userId: string, id: string): Promise<LoanGiven> {
    const l = await this.prisma.loanGiven.findFirst({ where: { id, userId }, include: INCLUDE });
    if (!l) throw notFound('Préstamo no encontrado');
    return this.serialize(l);
  }

  private async account(userId: string, accountId: string) {
    const a = await this.prisma.debitAccount.findFirst({ where: { id: accountId, userId, isSubAccount: false } });
    if (!a) throw notFound('Cuenta no encontrada');
    if (a.archivedAt) throw accountArchived(`La cuenta "${a.name}" está archivada`);
    return a;
  }

  private pastDate(value: string, field: string, now: Date): Date {
    if (!DATE.test(value)) throw validationError(`${field} debe ser YYYY-MM-DD`);
    const d = parseCivilDateOnly(value);
    if (d.getTime() > civilToday(now).getTime()) throw validationError('La fecha no puede ser futura');
    return d;
  }

  async create(userId: string, dto: CreateLoanGivenRequest, now: Date = new Date()): Promise<LoanGiven> {
    const borrower = dto.borrower.trim();
    if (!borrower) throw validationError('Indica a quién le prestaste');
    const date = this.pastDate(dto.date, 'date', now);
    const account = await this.account(userId, dto.account_id);
    const amount = dec(dto.amount);
    const id = await this.prisma.$transaction(async (tx) => {
      const mov = await this.accounts.applyLoanMovementInTx(tx, userId, account.id, amount, `Préstamo a: ${borrower}`.slice(0, 255), date, 'out', null, GIVEN_TYPES);
      const l = await tx.loanGiven.create({
        data: {
          userId, borrower: borrower.slice(0, 120), principal: amount, date, accountId: account.id, note: dto.note?.trim() || null,
          debitTransactionId: mov.transactionId, operationId: mov.operationId,
        },
      });
      return l.id;
    });
    return this.detail(userId, id);
  }

  async update(userId: string, id: string, dto: UpdateLoanGivenRequest): Promise<LoanGiven> {
    await this.detail(userId, id);
    const data: Prisma.LoanGivenUpdateInput = {};
    if (dto.borrower !== undefined) {
      if (!dto.borrower.trim()) throw validationError('Indica a quién le prestaste');
      data.borrower = dto.borrower.trim().slice(0, 120);
    }
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    await this.prisma.loanGiven.update({ where: { id }, data });
    return this.detail(userId, id);
  }

  /** Préstamo activo bloqueado en la tx (dos cobros a la vez no rebasan el pendiente). */
  private async locked(tx: Tx, userId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM loans_given WHERE id = ${id} FOR UPDATE`;
    const l = await tx.loanGiven.findFirst({ where: { id, userId }, include: { collections: { select: { amount: true } } } });
    if (!l) throw notFound('Préstamo no encontrado');
    if (l.status !== 'active') throw validationError(l.status === 'collected' ? 'El préstamo ya está cobrado' : 'El préstamo está cancelado');
    return { loan: l, outstanding: l.principal.minus(collectedOf(l.collections)) };
  }

  /** Cobro (abono recibido); `amount: 'rest'` = el pendiente completo ("Marcar cobrado"). */
  async collect(userId: string, id: string, dto: CreateLoanCollectionRequest | (CollectLoanGivenRequest & { amount: 'rest' }), now: Date = new Date()): Promise<LoanGiven> {
    const date = this.pastDate(dto.date, 'date', now);
    const current = await this.detail(userId, id);
    const account = await this.account(userId, dto.account_id ?? current.account.id);
    await this.prisma.$transaction(async (tx) => {
      const { loan, outstanding } = await this.locked(tx, userId, id);
      if (date.getTime() < loan.date.getTime()) throw validationError('El cobro no puede ser anterior al préstamo');
      const amount = dto.amount === 'rest' ? outstanding : dec(dto.amount);
      if (amount.lte(0) || amount.gt(outstanding)) throw validationError(`El cobro debe ser mayor a 0 y hasta lo pendiente (${money(outstanding)})`);
      const mov = await this.accounts.applyLoanMovementInTx(tx, userId, account.id, amount, `Cobro de préstamo: ${loan.borrower}`.slice(0, 255), date, 'in', null, GIVEN_TYPES);
      await tx.loanGivenCollection.create({ data: { userId, loanGivenId: id, date, amount, accountId: account.id, debitTransactionId: mov.transactionId, operationId: mov.operationId } });
      if (outstanding.minus(amount).isZero()) await tx.loanGiven.update({ where: { id }, data: { status: 'collected', collectedAt: now } });
    });
    return this.detail(userId, id);
  }

  /** Cancelar: el pendiente queda como no recuperado (sin movimiento ni gasto); el registro se conserva. */
  async cancel(userId: string, id: string, dto: CancelLoanGivenRequest, now: Date = new Date()): Promise<LoanGiven> {
    await this.prisma.$transaction(async (tx) => {
      const { loan, outstanding } = await this.locked(tx, userId, id);
      const note = dto.note?.trim();
      await tx.loanGiven.update({
        where: { id },
        data: { status: 'cancelled', cancelledAt: now, writtenOff: outstanding, ...(note ? { note: (loan.note ? `${loan.note} · ${note}` : note).slice(0, 500) } : {}) },
      });
    });
    return this.detail(userId, id);
  }
}
