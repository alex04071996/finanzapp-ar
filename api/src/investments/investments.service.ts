import { ConflictException, Injectable } from '@nestjs/common';
import { DebitTxType, Prisma, type TermInvestment as TermRow } from '@prisma/client';
import { randomUUID } from 'crypto';
import type {
  CreateTermInvestmentRequest,
  IsrRate,
  IsrRatesResponse,
  QuoteTermInvestmentRequest,
  ReinvestTermInvestmentRequest,
  SettleTermInvestmentRequest,
  TermInvestment,
  TermInvestmentFields,
  TermInvestmentsResponse,
  TermQuoteResponse,
  UpdateTermInvestmentRequest,
  TermStatusFilter,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { civilToday, diffInDays, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { accountArchived, notFound, validationError } from '../common/rejection';
import { estimate, isrRatesFor, splitReceived, suggestedPrice, termDays, type TermTerms } from './term-calc';
import { ratesOf, termsOf } from './term-ledger';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — inversiones a plazo (nivel "a plazo" de la liquidez). Gestión
// solo en la web; nada en la cola sin conexión. Reglas (ARCHITECTURE §9):
//  - Apertura: salida `term_open` por PF1 (no es gasto); "ya invertida" = sin salida.
//  - Devengado e ISR: ESTIMADOS al vuelo (term-calc), nunca se guardan.
//  - Cierre (vencimiento o retiro anticipado): manda el monto REAL recibido.
//    Regresa el capital (`term_close`) y la diferencia entra como `interest`
//    ("Rendimientos"); con pérdida solo regresa lo recibido (sin gasto).
//  - Reinversión: cierre + apertura en UNA operación (mismo operation_id).
//  - Nunca se borra si tiene movimientos.
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const ACCOUNT = { select: { id: true, name: true, archivedAt: true } } as const;
const INCLUDE = {
  sourceAccount: ACCOUNT,
  payoutAccount: ACCOUNT,
  renewedTo: { select: { id: true } },
  _count: { select: { transactions: true } },
} as const;
type Row = Prisma.TermInvestmentGetPayload<{ include: typeof INCLUDE }>;
const ref = (a: { id: string; name: string; archivedAt: Date | null }) => ({ id: a.id, name: a.name, archived: a.archivedAt !== null });

export type { TermStatusFilter };

@Injectable()
export class InvestmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────────────
  private serialize(r: Row, today: Date): TermInvestment {
    const est = estimate(termsOf(r), ratesOf(r), today);
    return {
      id: r.id,
      institution: r.institution,
      name: r.name,
      type: r.type,
      amount: money(r.amount),
      titles: r.titles,
      face_value: r.faceValue ? r.faceValue.toFixed(4) : null,
      annual_rate: r.annualRate.toFixed(4),
      day_basis: r.dayBasis === 360 ? 360 : 365,
      start_date: dateStr(r.startDate),
      maturity_date: dateStr(r.maturityDate),
      days_to_maturity: diffInDays(r.maturityDate, today),
      source_account: ref(r.sourceAccount),
      outflow_recorded: r.outflowRecorded,
      status: r.status,
      overdue: r.status === 'active' && r.maturityDate.getTime() < today.getTime(),
      isr_rates_applied: ratesOf(r),
      estimate: est,
      closed_at: dateStr(r.closedAt),
      received_amount: r.receivedAmount ? money(r.receivedAmount) : null,
      payout_account: r.payoutAccount ? ref(r.payoutAccount) : null,
      result: r.receivedAmount ? money(r.receivedAmount.minus(r.amount)) : null,
      renewed_from_id: r.renewedFromId,
      renewed_to_id: r.renewedTo?.id ?? null,
      has_movements: r._count.transactions > 0,
      note: r.note,
      created_at: isoStr(r.createdAt),
    };
  }

  async list(userId: string, status: TermStatusFilter = 'all', now: Date = new Date()): Promise<TermInvestmentsResponse> {
    const today = civilToday(now);
    const where: Prisma.TermInvestmentWhereInput = { userId };
    if (status === 'active') where.status = 'active';
    if (status === 'closed') where.status = { in: ['matured', 'withdrawn'] };
    const rows = await this.prisma.termInvestment.findMany({ where, include: INCLUDE });
    const active = rows.filter((r) => r.status === 'active').sort((a, b) => a.maturityDate.getTime() - b.maturityDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
    const closed = rows.filter((r) => r.status !== 'active').sort((a, b) => b.closedAt!.getTime() - a.closedAt!.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
    const items = [...active, ...closed].map((r) => this.serialize(r, today));
    const act = items.filter((i) => i.status === 'active');
    return {
      items,
      totals: {
        term: money(act.reduce((a, i) => a.plus(D(i.amount)), D(0))),
        accrued_net_estimate: money(act.reduce((a, i) => a.plus(D(i.estimate.accrued_net)), D(0))),
        active_count: act.length,
        overdue_count: act.filter((i) => i.overdue).length,
      },
    };
  }

  async detail(userId: string, id: string, now: Date = new Date()): Promise<TermInvestment> {
    const r = await this.prisma.termInvestment.findFirst({ where: { id, userId }, include: INCLUDE });
    if (!r) throw notFound('Inversión no encontrada');
    return this.serialize(r, civilToday(now));
  }

  // ── Validación ───────────────────────────────────────────────────────
  private date(value: string, field: string): Date {
    if (!DATE.test(value)) throw validationError(`${field} debe ser YYYY-MM-DD`);
    return parseCivilDateOnly(value);
  }

  private notFuture(d: Date, now: Date, what: string): void {
    if (d.getTime() > civilToday(now).getTime()) throw validationError(`${what} no puede ser futura`);
  }

  private async account(userId: string, accountId: string) {
    const a = await this.prisma.debitAccount.findFirst({ where: { id: accountId, userId, isSubAccount: false } });
    if (!a) throw notFound('Cuenta no encontrada');
    if (a.archivedAt) throw accountArchived(`La cuenta "${a.name}" está archivada`);
    return a;
  }

  /** Términos completos y coherentes (mismas reglas que los CHECK de la tabla). */
  private terms(f: { type: TermTerms['type']; amount: number | Prisma.Decimal; titles?: number | null; face_value?: number | Prisma.Decimal | null; annual_rate: number | Prisma.Decimal; day_basis: number; start_date: string | Date; maturity_date: string | Date }): TermTerms {
    const startDate = f.start_date instanceof Date ? f.start_date : this.date(f.start_date, 'start_date');
    const maturityDate = f.maturity_date instanceof Date ? f.maturity_date : this.date(f.maturity_date, 'maturity_date');
    if (maturityDate.getTime() <= startDate.getTime()) throw validationError('El vencimiento debe ser posterior al inicio');
    if (f.day_basis !== 360 && f.day_basis !== 365) throw validationError('La base de días debe ser 360 o 365');
    const amount = D(f.amount);
    if (amount.lte(0)) throw validationError('El monto debe ser mayor a 0');
    const annualRate = D(f.annual_rate);
    if (annualRate.lt(0) || annualRate.gte(100)) throw validationError('La tasa anual debe estar entre 0 y 100 %');
    if (f.type === 'DESCUENTO') {
      if (!f.titles || f.titles <= 0 || !Number.isInteger(f.titles)) throw validationError('Indica cuántos títulos compraste');
      if (f.face_value === null || f.face_value === undefined || D(f.face_value).lte(0)) throw validationError('Indica el valor nominal por título');
      const faceValue = D(f.face_value);
      if (faceValue.times(f.titles).lte(amount)) throw validationError('El valor nominal total debe ser mayor al precio pagado');
      return { type: f.type, amount, titles: f.titles, faceValue, annualRate, dayBasis: f.day_basis, startDate, maturityDate };
    }
    if (f.titles || (f.face_value !== null && f.face_value !== undefined)) throw validationError('Títulos y valor nominal solo aplican a CETES (a descuento)');
    return { type: 'AL_VENCIMIENTO', amount, titles: null, faceValue: null, annualRate, dayBasis: f.day_basis, startDate, maturityDate };
  }

  private async rateTable(tx: Pick<Tx, 'isrWithholdingRate'> = this.prisma): Promise<Map<number, Prisma.Decimal>> {
    const rows = await tx.isrWithholdingRate.findMany();
    return new Map(rows.map((r) => [r.year, r.rate]));
  }

  private label(t: { institution: string; name?: string | null }): string {
    return `${t.institution}${t.name ? ` · ${t.name}` : ''}`;
  }

  // ── Cálculo para el formulario ───────────────────────────────────────
  async quote(dto: QuoteTermInvestmentRequest, now: Date = new Date()): Promise<TermQuoteResponse> {
    const start = this.date(dto.start_date, 'start_date');
    const maturity = this.date(dto.maturity_date, 'maturity_date');
    const days = termDays(start, maturity);
    let suggested: Prisma.Decimal | null = null;
    if (dto.type === 'DESCUENTO' && dto.titles && dto.face_value) suggested = suggestedPrice(dto.titles, D(dto.face_value), D(dto.annual_rate), dto.day_basis, days);
    const amount = dto.amount ?? suggested;
    if (amount === null || amount === undefined) throw validationError('Indica el monto invertido');
    const t = this.terms({ ...dto, amount });
    const rates = isrRatesFor(t.startDate, t.maturityDate, await this.rateTable());
    return { amount: money(t.amount), suggested_price: suggested ? money(suggested) : null, isr_rates: rates, estimate: estimate(t, rates, civilToday(now)) };
  }

  // ── Apertura ─────────────────────────────────────────────────────────
  /** Crea la inversión y su salida (si aplica) dentro de `tx`; devuelve su id. */
  private async openInTx(
    tx: Tx,
    userId: string,
    f: TermInvestmentFields & { source_account_id: string },
    t: TermTerms,
    recordOutflow: boolean,
    opts: { operationId?: string; renewedFromId?: string } = {},
  ): Promise<string> {
    const institution = f.institution.trim();
    if (!institution) throw validationError('Indica la institución');
    const rates = isrRatesFor(t.startDate, t.maturityDate, await this.rateTable(tx));
    const inv = await tx.termInvestment.create({
      data: {
        userId,
        institution: institution.slice(0, 120),
        name: f.name?.trim() ? f.name.trim().slice(0, 120) : null,
        type: t.type,
        amount: t.amount,
        titles: t.titles,
        faceValue: t.faceValue,
        annualRate: t.annualRate,
        dayBasis: t.dayBasis,
        startDate: t.startDate,
        maturityDate: t.maturityDate,
        isrRatesApplied: rates as unknown as Prisma.InputJsonValue,
        sourceAccountId: f.source_account_id,
        outflowRecorded: recordOutflow,
        renewedFromId: opts.renewedFromId ?? null,
        note: f.note?.trim() ? f.note.trim().slice(0, 500) : null,
      },
    });
    if (recordOutflow) {
      const mov = await this.accounts.applyTermMovementInTx(tx, userId, f.source_account_id, t.amount, `Inversión: ${this.label({ institution, name: f.name })}`.slice(0, 255), t.startDate, 'term_open', inv.id, opts.operationId ?? null);
      await tx.termInvestment.update({ where: { id: inv.id }, data: { openOperationId: mov.operationId } });
    }
    return inv.id;
  }

  async create(userId: string, dto: CreateTermInvestmentRequest, now: Date = new Date()): Promise<TermInvestment> {
    const t = this.terms(dto);
    this.notFuture(t.startDate, now, 'La fecha de inicio');
    await this.account(userId, dto.source_account_id);
    const id = await this.prisma.$transaction((tx) => this.openInTx(tx, userId, dto, t, dto.record_outflow ?? true));
    return this.detail(userId, id, now);
  }

  // ── Edición (solo activas) ───────────────────────────────────────────
  async update(userId: string, id: string, dto: UpdateTermInvestmentRequest, now: Date = new Date()): Promise<TermInvestment> {
    await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockedActive(tx, userId, id);
      const t = this.terms({
        type: cur.type,
        amount: dto.amount ?? cur.amount,
        titles: dto.titles !== undefined ? dto.titles : cur.titles,
        face_value: dto.face_value !== undefined ? dto.face_value : cur.faceValue,
        annual_rate: dto.annual_rate ?? cur.annualRate,
        day_basis: dto.day_basis ?? cur.dayBasis,
        start_date: dto.start_date ?? cur.startDate,
        maturity_date: dto.maturity_date ?? cur.maturityDate,
      });
      this.notFuture(t.startDate, now, 'La fecha de inicio');
      const sourceId = dto.source_account_id ?? cur.sourceAccountId;
      if (dto.source_account_id && dto.source_account_id !== cur.sourceAccountId) await this.account(userId, dto.source_account_id);
      const institution = dto.institution !== undefined ? dto.institution.trim() : cur.institution;
      if (!institution) throw validationError('Indica la institución');
      const datesChanged = t.startDate.getTime() !== cur.startDate.getTime() || t.maturityDate.getTime() !== cur.maturityDate.getTime();
      const reroute = cur.outflowRecorded && (!t.amount.equals(cur.amount) || sourceId !== cur.sourceAccountId || t.startDate.getTime() !== cur.startDate.getTime());
      let openOperationId = cur.openOperationId;
      if (reroute) {
        // Igual que editar un movimiento con operation_id: revierte la salida y la re-enruta (409 si una cuenta quedaría negativa).
        const rows = await tx.debitTransaction.findMany({ where: { termInvestmentId: id, type: DebitTxType.term_open } });
        await this.accounts.revertOperationRows(tx, rows);
        const name = dto.name !== undefined ? dto.name : cur.name;
        const mov = await this.accounts.applyTermMovementInTx(tx, userId, sourceId, t.amount, `Inversión: ${this.label({ institution, name })}`.slice(0, 255), t.startDate, 'term_open', id);
        openOperationId = mov.operationId;
      }
      await tx.termInvestment.update({
        where: { id },
        data: {
          institution: institution.slice(0, 120),
          ...(dto.name !== undefined ? { name: dto.name?.trim() ? dto.name.trim().slice(0, 120) : null } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() ? dto.note.trim().slice(0, 500) : null } : {}),
          amount: t.amount,
          titles: t.titles,
          faceValue: t.faceValue,
          annualRate: t.annualRate,
          dayBasis: t.dayBasis,
          startDate: t.startDate,
          maturityDate: t.maturityDate,
          sourceAccountId: sourceId,
          openOperationId,
          // Fechas nuevas → foto nueva de las tasas de los ejercicios que abarca.
          ...(datesChanged ? { isrRatesApplied: isrRatesFor(t.startDate, t.maturityDate, await this.rateTable(tx)) as unknown as Prisma.InputJsonValue } : {}),
        },
      });
    });
    return this.detail(userId, id, now);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM term_investments WHERE id = ${id} FOR UPDATE`;
      const r = await tx.termInvestment.findFirst({ where: { id, userId }, include: { _count: { select: { transactions: true } }, renewedTo: { select: { id: true } } } });
      if (!r) throw notFound('Inversión no encontrada');
      if (r._count.transactions > 0 || r.renewedFromId || r.renewedTo) throw new ConflictException('La inversión tiene movimientos: no se puede borrar (regístrala como vencida o retirada)');
      await tx.termInvestment.delete({ where: { id } });
    });
  }

  // ── Cierre ───────────────────────────────────────────────────────────
  private async lockedActive(tx: Tx, userId: string, id: string): Promise<TermRow> {
    await tx.$queryRaw`SELECT id FROM term_investments WHERE id = ${id} FOR UPDATE`;
    const r = await tx.termInvestment.findFirst({ where: { id, userId } });
    if (!r) throw notFound('Inversión no encontrada');
    if (r.status !== 'active') throw new ConflictException(r.status === 'matured' ? 'La inversión ya está registrada como vencida' : 'La inversión ya está registrada como retirada');
    return r;
  }

  /** Registra el cierre con el monto REAL; devuelve el operation_id usado (o null). */
  private async closeInTx(tx: Tx, userId: string, inv: TermRow, dto: SettleTermInvestmentRequest, now: Date, forcedOperationId: string | null): Promise<string | null> {
    const date = this.date(dto.date, 'date');
    this.notFuture(date, now, 'La fecha');
    if (date.getTime() < inv.startDate.getTime()) throw validationError('La fecha no puede ser anterior al inicio');
    if (dto.kind === 'maturity' && date.getTime() < inv.maturityDate.getTime()) throw validationError('Antes del vencimiento, regístrala como retiro anticipado');
    if (dto.kind === 'withdrawal' && date.getTime() >= inv.maturityDate.getTime()) throw validationError('En o después del vencimiento, regístrala como vencida');
    const received = D(dto.received_amount);
    if (received.lt(0)) throw validationError('El monto recibido no puede ser negativo');
    const payoutId = dto.payout_account_id ?? inv.sourceAccountId;
    await this.account(userId, payoutId);
    const { capital, interest } = splitReceived(inv.amount, received);
    // Varias filas (capital + rendimiento, o reinversión) → un operation_id común.
    const op = forcedOperationId ?? (interest.gt(0) && capital.gt(0) ? randomUUID() : null);
    const label = this.label(inv);
    let usedOp = op;
    if (capital.gt(0)) {
      const m = await this.accounts.applyTermMovementInTx(tx, userId, payoutId, capital, `Capital de inversión: ${label}`.slice(0, 255), date, 'term_close', inv.id, op);
      usedOp ??= m.operationId;
    }
    if (interest.gt(0)) await this.accounts.applyTermMovementInTx(tx, userId, payoutId, interest, `Rendimiento: ${label}`.slice(0, 255), date, 'interest', inv.id, op);
    await tx.termInvestment.update({
      where: { id: inv.id },
      data: { status: dto.kind === 'maturity' ? 'matured' : 'withdrawn', closedAt: date, receivedAmount: received, payoutAccountId: payoutId, closeOperationId: usedOp },
    });
    return usedOp;
  }

  async settle(userId: string, id: string, dto: SettleTermInvestmentRequest, now: Date = new Date()): Promise<TermInvestment> {
    await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockedActive(tx, userId, id);
      await this.closeInTx(tx, userId, inv, dto, now, null);
    });
    return this.detail(userId, id, now);
  }

  /** Cierre + apertura de la siguiente en UNA operación. Devuelve la nueva. */
  async reinvest(userId: string, id: string, dto: ReinvestTermInvestmentRequest, now: Date = new Date()): Promise<TermInvestment> {
    const newId = await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockedActive(tx, userId, id);
      const op = randomUUID();
      await this.closeInTx(tx, userId, inv, dto, now, op);
      const amount = dto.mode === 'capital' ? inv.amount : D(dto.received_amount);
      if (amount.lte(0)) throw validationError('No hay monto que reinvertir');
      const t = this.terms({ ...dto.next, amount, start_date: dto.date });
      const source = dto.payout_account_id ?? inv.sourceAccountId;
      return this.openInTx(tx, userId, { ...dto.next, amount: amount.toNumber(), start_date: dto.date, source_account_id: source }, t, true, { operationId: op, renewedFromId: inv.id });
    });
    return this.detail(userId, newId, now);
  }

  // ── Avisos (job de las 08:00) ────────────────────────────────────────
  /** Alerta en el panel el día del vencimiento (o al día siguiente si el job no corrió); una vez por inversión. */
  async maturityAlerts(now: Date = new Date()): Promise<{ userId: string; id: string; title: string; message: string }[]> {
    const today = civilToday(now);
    const due = await this.prisma.termInvestment.findMany({ where: { status: 'active', maturityDate: { lte: today } } });
    if (!due.length) return [];
    const sent = await this.prisma.notificationKey.findMany({ // Fase 12-1: registro de enviadas
      where: { type: 'term_investment_maturity', referenceId: { in: due.map((d) => d.id) } },
      select: { referenceId: true },
    });
    const done = new Set(sent.map((s) => s.referenceId));
    return due
      .filter((d) => !done.has(d.id))
      .map((d) => {
        const e = estimate(termsOf(d), ratesOf(d), today);
        const when = d.maturityDate.getTime() === today.getTime() ? 'vence hoy' : `venció el ${dateStr(d.maturityDate).split('-').reverse().join('/')}`;
        return {
          userId: d.userId,
          id: d.id,
          title: `Tu inversión en ${d.institution} ${when}`.slice(0, 100),
          message: `Capital $${money(d.amount)}; neto estimado $${e.net_interest}. Registra en la web el monto real que llegó.`,
        };
      });
  }

  // ── Tasas de ISR por ejercicio ───────────────────────────────────────
  private isrRate(r: { year: number; rate: Prisma.Decimal; updatedAt: Date }): IsrRate {
    return { year: r.year, rate: r.rate.toFixed(4), updated_at: isoStr(r.updatedAt) };
  }

  async isrRates(): Promise<IsrRatesResponse> {
    const rows = await this.prisma.isrWithholdingRate.findMany({ orderBy: { year: 'asc' } });
    return { items: rows.map((r) => this.isrRate(r)) };
  }

  async upsertIsrRate(year: number, rate: number): Promise<IsrRatesResponse> {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw validationError('El ejercicio debe estar entre 2000 y 2100');
    if (!(rate >= 0 && rate < 100)) throw validationError('La tasa debe estar entre 0 y 100 %');
    await this.prisma.isrWithholdingRate.upsert({ where: { year }, create: { year, rate: D(rate) }, update: { rate: D(rate) } });
    return this.isrRates();
  }

  /** Las inversiones guardan su foto de tasas: borrar un ejercicio solo afecta las nuevas. */
  async deleteIsrRate(year: number): Promise<IsrRatesResponse> {
    const n = await this.prisma.isrWithholdingRate.deleteMany({ where: { year } });
    if (!n.count) throw notFound('Ejercicio no encontrado');
    return this.isrRates();
  }
}

