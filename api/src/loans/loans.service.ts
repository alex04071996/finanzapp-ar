import { Injectable } from '@nestjs/common';
import { Prisma, type Loan as LoanRow } from '@prisma/client';
import type {
  CreateLoanRequest,
  CreditSimulationRequest,
  CreditSimulationResponse,
  Loan,
  LoanDetail,
  LoanPreviewRequest,
  LoanPreviewResponse,
  LoanScheduleRow,
  LoansResponse,
  LoansSyncSection,
  PrepaymentMode,
  UpdateLoanRequest,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { TEMPLATE_INCLUDE } from '../recurring/recurring.serializers';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { accountArchived, notFound, validationError } from '../common/rejection';
import { buildSchedule, DEC_ZERO, dec, totals, type ScheduleRow } from './amortization';
import { outstandingOf, pendingRows, regenerate, replacePending } from './loan-ledger';
import { defaultFirstPayment, simulateCredit } from './credit-simulation';
import { LoansGivenService } from './loans-given.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — préstamos RECIBIDOS. Alta: tabla + plantilla recurrente de pago
// (siempre con confirmación) + desembolso opcional a la cuenta. Abono extra y
// conciliación regeneran SOLO la tabla pendiente. Reglas en ARCHITECTURE §4.
// ─────────────────────────────────────────────────────────────────────────

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const VAT_DEFAULT: Record<string, boolean> = { personal: true, auto: true, payroll: true, mortgage: false, informal: false };

const rowOut = (r: ScheduleRow | (Omit<ScheduleRow, never> & { paid?: boolean }), paid = false): LoanScheduleRow => ({
  number: r.number,
  due_date: dateStr(r.dueDate),
  payment: money(r.payment),
  principal: money(r.principal),
  interest: money(r.interest),
  vat: money(r.vat),
  balance: money(r.balance),
  paid,
});

type LoanWithLinks = LoanRow & {
  account: { id: string; name: string; archivedAt: Date | null };
  schedule: { number: number; dueDate: Date; payment: Prisma.Decimal; principal: Prisma.Decimal; interest: Prisma.Decimal; vat: Prisma.Decimal; balance: Prisma.Decimal; paid: boolean }[];
  payments: { principal: Prisma.Decimal; interest: Prisma.Decimal; vat: Prisma.Decimal }[];
  templates: { id: string }[];
};
const INCLUDE = {
  account: { select: { id: true, name: true, archivedAt: true } },
  schedule: { orderBy: { number: 'asc' as const } },
  payments: { select: { principal: true, interest: true, vat: true } },
  templates: { where: { archivedAt: null }, select: { id: true } },
};

@Injectable()
export class LoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly occurrences: RecurringOccurrencesService,
    private readonly given: LoansGivenService, // Fase 9-2
  ) {}

  // ───────────── consulta ─────────────

  private serialize(l: LoanWithLinks): Loan {
    const pending = l.schedule.filter((r) => !r.paid);
    const sum = (f: (p: LoanWithLinks['payments'][number]) => Prisma.Decimal) => l.payments.reduce((a, p) => a.plus(f(p)), DEC_ZERO);
    return {
      id: l.id,
      kind: l.kind,
      lender: l.lender,
      principal: money(l.principal),
      annual_rate: l.annualRate.toFixed(4),
      term_payments: l.termPayments,
      frequency: l.frequency,
      vat_on_interest: l.vatOnInterest,
      first_payment_date: dateStr(l.firstPaymentDate),
      disbursement_date: dateStr(l.disbursementDate),
      account: { id: l.account.id, name: l.account.name, archived: l.account.archivedAt !== null },
      register_disbursement: l.registerDisbursement,
      property_id: l.propertyId, // Fase 10a-2
      status: l.status,
      note: l.note,
      outstanding: money(outstandingOf(pending)),
      paid_principal: money(sum((p) => p.principal)),
      paid_interest: money(sum((p) => p.interest)),
      paid_vat: money(sum((p) => p.vat)),
      payments_made: l.schedule.length - pending.length,
      payments_left: pending.length,
      current_payment: pending[0] ? money(pending[0].payment) : null,
      next_due: pending[0] ? dateStr(pending[0].dueDate) : null,
      last_due: l.schedule.length ? dateStr(l.schedule[l.schedule.length - 1]!.dueDate) : null,
      template_id: l.templates[0]?.id ?? null,
      paid_off_at: isoStr(l.paidOffAt),
      created_at: isoStr(l.createdAt),
    };
  }

  async list(userId: string, now: Date = new Date()): Promise<LoansResponse> {
    const rows = await this.prisma.loan.findMany({ where: { userId }, include: INCLUDE, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }] });
    const items = rows.map((l) => this.serialize(l));
    const month = dateStr(civilToday(now)).slice(0, 7);
    let outstanding = DEC_ZERO;
    let thisMonth = DEC_ZERO;
    let next: string | null = null;
    for (const l of rows) {
      if (l.status !== 'active') continue;
      outstanding = outstanding.plus(outstandingOf(l.schedule.filter((r) => !r.paid)));
      for (const r of l.schedule) if (dateStr(r.dueDate).slice(0, 7) === month) thisMonth = thisMonth.plus(r.payment);
      const n = l.schedule.find((r) => !r.paid);
      if (n && (!next || dateStr(n.dueDate) < next)) next = dateStr(n.dueDate);
    }
    return { items, totals: { outstanding: money(outstanding), payment_this_month: money(thisMonth), next_due: next } };
  }

  async detail(userId: string, id: string): Promise<LoanDetail> {
    const l = await this.owned(userId, id);
    const [payments, prepayments, reconciliations] = await Promise.all([
      this.prisma.loanPayment.findMany({ where: { loanId: id }, orderBy: { date: 'desc' }, include: { scheduleRow: { select: { number: true } } } }),
      this.prisma.loanPrepayment.findMany({ where: { loanId: id }, orderBy: { date: 'desc' } }),
      this.prisma.loanReconciliation.findMany({ where: { loanId: id }, orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      ...this.serialize(l),
      schedule: l.schedule.map((r) => rowOut(r, r.paid)),
      payments: payments.map((p) => ({
        id: p.id, date: dateStr(p.date), amount: money(p.amount), principal: money(p.principal), interest: money(p.interest), vat: money(p.vat), number: p.scheduleRow?.number ?? null,
      })),
      prepayments: prepayments.map((p) => ({ id: p.id, date: dateStr(p.date), amount: money(p.amount), mode: p.mode as PrepaymentMode })),
      reconciliations: reconciliations.map((r) => ({
        id: r.id, date: dateStr(r.date), bank_balance: money(r.bankBalance), app_balance: money(r.appBalance), difference: money(r.difference), adopted: r.adopted,
      })),
    };
  }

  /** Sección del paquete de sync: la lista + el detalle de cada préstamo + los otorgados (Fase 9-2). */
  async syncSection(userId: string, now: Date = new Date()): Promise<LoansSyncSection> {
    const [list, given] = await Promise.all([this.list(userId, now), this.given.list(userId)]);
    const details = await Promise.all(list.items.map((l) => this.detail(userId, l.id)));
    return { ...list, details, given };
  }

  /** Fase 9-2 — simulador de crédito con intereses (no guarda nada). */
  simulateCredit(dto: CreditSimulationRequest, now: Date = new Date()): CreditSimulationResponse {
    if (dto.first_payment_date !== undefined && !DATE.test(dto.first_payment_date)) throw validationError('first_payment_date debe ser YYYY-MM-DD');
    const first = dto.first_payment_date ? parseCivilDateOnly(dto.first_payment_date) : defaultFirstPayment(dateStr(civilToday(now)).slice(0, 7));
    try {
      return simulateCredit({
        price: dec(dto.price), down: dec(dto.down_payment), annualRate: dto.annual_rate, n: dto.term_payments,
        frequency: dto.frequency, vat: dto.vat_on_interest, firstDate: first,
      }).result;
    } catch (e) {
      throw validationError(e instanceof Error ? e.message : 'Simulación inválida');
    }
  }

  private async owned(userId: string, id: string): Promise<LoanWithLinks> {
    const l = await this.prisma.loan.findFirst({ where: { id, userId }, include: INCLUDE });
    if (!l) throw notFound('Préstamo no encontrado');
    return l;
  }

  // ───────────── alta y vista previa ─────────────

  preview(dto: LoanPreviewRequest): LoanPreviewResponse {
    if (!DATE.test(dto.first_payment_date)) throw validationError('first_payment_date debe ser YYYY-MM-DD');
    const rows = this.schedule({ principal: dto.principal, annualRate: dto.annual_rate, n: dto.term_payments, frequency: dto.frequency, vat: dto.vat_on_interest, first: dto.first_payment_date });
    const t = totals(rows);
    return {
      schedule: rows.map((r) => rowOut(r)),
      payment: money(rows[0]!.payment),
      total_paid: money(t.paid),
      total_interest: money(t.interest),
      total_vat: money(t.vat),
    };
  }

  private schedule(i: { principal: number; annualRate: number; n: number; frequency: 'monthly' | 'semimonthly'; vat: boolean; first: string }): ScheduleRow[] {
    try {
      return buildSchedule({ balance: dec(i.principal), annualRate: i.annualRate, frequency: i.frequency, vat: i.vat, firstDate: parseCivilDateOnly(i.first), n: i.n });
    } catch (e) {
      throw validationError(e instanceof Error ? e.message : 'Tabla inválida');
    }
  }

  async create(userId: string, dto: CreateLoanRequest, now: Date = new Date()): Promise<LoanDetail> {
    for (const [k, v] of [['first_payment_date', dto.first_payment_date], ['disbursement_date', dto.disbursement_date]] as const) {
      if (!DATE.test(v)) throw validationError(`${k} debe ser YYYY-MM-DD`);
    }
    if (dto.first_payment_date < dto.disbursement_date) throw validationError('El primer pago no puede ser antes del desembolso');
    const lender = dto.lender.trim();
    if (!lender) throw validationError('Indica quién te prestó');
    const account = await this.prisma.debitAccount.findFirst({ where: { id: dto.account_id, userId, isSubAccount: false } });
    if (!account) throw notFound('Cuenta no encontrada');
    if (account.archivedAt) throw accountArchived(`La cuenta "${account.name}" está archivada`);
    const vat = dto.vat_on_interest ?? VAT_DEFAULT[dto.kind] ?? false;
    const rows = this.schedule({ principal: dto.principal, annualRate: dto.annual_rate, n: dto.term_payments, frequency: dto.frequency, vat, first: dto.first_payment_date });
    const first = parseCivilDateOnly(dto.first_payment_date);
    const today = civilToday(now);

    const loanId = await this.prisma.$transaction(async (tx) => {
      const loan = await tx.loan.create({
        data: {
          userId, kind: dto.kind, lender: lender.slice(0, 120), principal: dec(dto.principal), annualRate: dec(dto.annual_rate),
          termPayments: dto.term_payments, frequency: dto.frequency, vatOnInterest: vat, firstPaymentDate: first,
          disbursementDate: parseCivilDateOnly(dto.disbursement_date), accountId: account.id, registerDisbursement: dto.register_disbursement,
          note: dto.note?.trim() || null,
        },
      });
      await tx.loanScheduleRow.createMany({
        data: rows.map((r) => ({ loanId: loan.id, number: r.number, dueDate: r.dueDate, payment: r.payment, principal: r.principal, interest: r.interest, vat: r.vat, balance: r.balance })),
      });
      if (dto.register_disbursement) {
        await this.accounts.applyLoanMovementInTx(tx, userId, account.id, dec(dto.principal), `Desembolso: ${lender}`.slice(0, 255), parseCivilDateOnly(dto.disbursement_date), 'in');
      }
      // Plantilla de pago: siempre con confirmación; las fechas son las de la tabla.
      await tx.recurringTemplate.create({
        data: {
          userId, kind: 'loan_payment', loanId: loan.id, accountId: account.id, description: `Pago: ${lender}`.slice(0, 255),
          amount: rows[0]!.payment, frequency: dto.frequency, startDate: first, endType: 'count', maxOccurrences: rows.length,
          mode: 'confirm', generatedThrough: addDays(today, -1),
        },
      });
      return loan.id;
    });
    const t = await this.prisma.recurringTemplate.findFirstOrThrow({ where: { loanId }, include: TEMPLATE_INCLUDE });
    await this.occurrences.generateTemplate(t, today);
    return this.detail(userId, loanId);
  }

  async update(userId: string, id: string, dto: UpdateLoanRequest): Promise<LoanDetail> {
    await this.owned(userId, id);
    const data: Prisma.LoanUpdateInput = {};
    if (dto.lender !== undefined) {
      if (!dto.lender.trim()) throw validationError('Indica quién te prestó');
      data.lender = dto.lender.trim().slice(0, 120);
    }
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    await this.prisma.loan.update({ where: { id }, data });
    return this.detail(userId, id);
  }

  // ───────────── abono extra y conciliación ─────────────

  /** Abono extra a capital: reduce el plazo (misma cuota) o la cuota (mismos pagos). `dry_run`: solo la tabla nueva. */
  async prepay(
    userId: string,
    id: string,
    dto: { amount: number; date: string; mode: PrepaymentMode; dry_run?: boolean },
    now: Date = new Date(),
  ): Promise<LoanDetail | { schedule: LoanScheduleRow[]; outstanding: string }> {
    const loan = await this.owned(userId, id);
    if (loan.status !== 'active') throw validationError('El préstamo ya está liquidado');
    if (!DATE.test(dto.date)) throw validationError('date debe ser YYYY-MM-DD');
    const date = parseCivilDateOnly(dto.date);
    if (date.getTime() > civilToday(now).getTime()) throw validationError('La fecha no puede ser futura');

    if (dto.dry_run) {
      // Solo vista previa: no muta nada, no necesita bloqueo.
      const pending = await pendingRows(this.prisma, id);
      const current = outstandingOf(pending);
      const amount = dec(dto.amount);
      if (amount.lte(0) || amount.gt(current)) throw validationError(`El abono debe ser mayor a 0 y hasta el saldo pendiente (${money(current)})`);
      const rows = regenerate(loan, pending[0]!, current.minus(amount), dto.mode === 'reduce_term' ? { payment: pending[0]!.payment } : { n: pending.length });
      return { schedule: rows.map((r) => rowOut(r)), outstanding: money(current.minus(amount)) };
    }

    await this.prisma.$transaction(async (tx) => {
      // H-1: bloquea el préstamo ANTES de leer su saldo pendiente — serializa
      // con otro prepago concurrente y con `registerLoanPayment` (abono
      // programado vía recurrente), que toma el MISMO candado.
      await tx.$queryRaw`SELECT id FROM loans WHERE id = ${id} FOR UPDATE`;
      const pending = await pendingRows(tx, id);
      const current = outstandingOf(pending);
      const amount = dec(dto.amount);
      if (amount.lte(0) || amount.gt(current)) throw validationError(`El abono debe ser mayor a 0 y hasta el saldo pendiente (${money(current)})`);
      const rows = regenerate(loan, pending[0]!, current.minus(amount), dto.mode === 'reduce_term' ? { payment: pending[0]!.payment } : { n: pending.length });
      const mov = await this.accounts.applyLoanMovementInTx(tx, userId, loan.accountId, amount, `Abono a capital: ${loan.lender}`.slice(0, 255), date, 'out');
      await tx.loanPrepayment.create({ data: { loanId: id, date, amount, mode: dto.mode, debitTransactionId: mov.transactionId, operationId: mov.operationId } });
      await replacePending(tx, id, rows);
    });
    return this.detail(userId, id);
  }

  /** Conciliación con el estado de cuenta: registra la diferencia y, si `adopt`, el saldo del banco pasa a ser el pendiente (misma cuota). */
  async reconcile(userId: string, id: string, dto: { bank_balance: number; date: string; adopt: boolean }, now: Date = new Date()): Promise<LoanDetail> {
    const loan = await this.owned(userId, id);
    if (loan.status !== 'active') throw validationError('El préstamo ya está liquidado');
    if (!DATE.test(dto.date)) throw validationError('date debe ser YYYY-MM-DD');
    if (dto.date > dateStr(civilToday(now))) throw validationError('La fecha no puede ser futura');
    const pending = await pendingRows(this.prisma, id);
    const app = outstandingOf(pending);
    const bank = dec(dto.bank_balance);
    if (bank.lt(0)) throw validationError('El saldo del banco no puede ser negativo');
    const diff = bank.minus(app);
    const rows = dto.adopt && !diff.isZero() ? regenerate(loan, pending[0]!, bank, { payment: pending[0]!.payment }) : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.loanReconciliation.create({
        data: { loanId: id, date: parseCivilDateOnly(dto.date), bankBalance: bank, appBalance: app, difference: diff, adopted: Boolean(rows) },
      });
      if (rows) await replacePending(tx, id, rows);
    });
    return this.detail(userId, id);
  }
}
