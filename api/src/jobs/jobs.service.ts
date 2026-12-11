import { ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DebitTxType, IncomeCategory, JobKind, PeriodStatus, Prisma } from '@prisma/client';
import type {
  Client,
  ClientsResponse,
  CreateJobPaymentRequest,
  Job,
  JobCost,
  JobDetail,
  JobPayment,
  JobRefund,
  JobsResponse,
  JobsSyncSection,
  JobStatus,
  ScheduledEvent,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import type { IdempotencyScope } from '../common/idempotency/idempotency.service';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { DEFAULT_SOURCE_BY_KIND } from '../common/category-labels';
import {
  accountArchived,
  amountExceedsPending,
  amountExceedsRefundable,
  jobNotCollected,
  periodClosed,
  clientHasJobs,
  jobHasMovements,
  jobNotOpen,
  notFound,
  validationError,
} from '../common/rejection';
import type {
  CancelJobDto,
  CreateClientDto,
  CreateJobDto,
  JobExpectedPaymentDto,
  JobPaymentBreakdownDto,
  CreateJobRefundDto,
  QuickSaleDto,
  UpdateClientDto,
  UpdateJobDto,
} from './dto/jobs.dto';
import {
  ZERO,
  allocateExpected,
  breakdownError,
  breakdownOf,
  cents,
  jobTotals,
  money,
  paymentFigures,
  refundIncome,
  type Breakdown,
} from './job-calc';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — INGRESOS EXTRA: clientes, trabajos, cobros y costos ligados.
// Cobro = depósito normal (ruta del depósito, con su `operation_id` siempre) con la
// fuente del trabajo + `job_id` + `job_payment_id`, y su registro con el desglose.
// El depósito de un cobro no se edita desde Débito (409 JOB_PAYMENT_LOCKED): se
// borra aquí y se registra otra vez. Cancelar guarda el no recuperado; nada se
// borra. Reglas en ARCHITECTURE §4 y job-calc.ts.
// ─────────────────────────────────────────────────────────────────────────

// Fase 11-2 — tipo (servicio | artículo) y origen (texto libre) del ingreso extra.
// Finanzas personales, no sistema empresarial: sin inventario, comisiones, costo de
// ventas ni devoluciones. La mercancía es un gasto al comprarla; se liga a la venta.

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ACCOUNT = { select: { id: true, name: true, archivedAt: true } } as const;
const JOB_INCLUDE = {
  client: { select: { id: true, name: true } },
  expectedPayments: { orderBy: [{ dueDate: 'asc' as const }, { createdAt: 'asc' as const }] },
  payments: {
    orderBy: [{ date: 'desc' as const }, { createdAt: 'desc' as const }],
    include: { account: ACCOUNT, debitTransactions: { select: { description: true }, orderBy: { createdAt: 'asc' as const }, take: 1 } },
  },
  refunds: { orderBy: [{ date: 'desc' as const }, { createdAt: 'desc' as const }], include: { account: ACCOUNT } }, // Fase 12-1
} satisfies Prisma.JobInclude;
type JobRow = Prisma.JobGetPayload<{ include: typeof JOB_INCLUDE }>;

const ref = (a: { id: string; name: string; archivedAt: Date | null }) => ({ id: a.id, name: a.name, archived: a.archivedAt !== null });
const paymentBreakdown = (p: JobRow['payments'][number]): Breakdown | null => breakdownOf(p);

function wireBreakdown(b: JobPaymentBreakdownDto | null | undefined): Breakdown | null {
  if (!b) return null;
  return { subtotal: cents(b.subtotal), vat: cents(b.vat), isrWithheld: cents(b.isr_withheld ?? 0), vatWithheld: cents(b.vat_withheld ?? 0) };
}

export interface JobFilters {
  kind?: JobKind;
  origin?: string; // '' = sin origen; si no, sin distinguir mayúsculas
}

/** Origen tal como se escribe: espacios colapsados y recortado a 60; vacío = sin origen. */
export function cleanOrigin(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return v || null;
}

/** Σ costos ligados por trabajo (gastos de débito + compras con tarjeta). */
async function costsByJob(db: Db, userId: string, jobIds?: string[]): Promise<Map<string, Prisma.Decimal>> {
  const where = { userId, jobId: jobIds ? { in: jobIds } : { not: null } };
  const [debit, credit] = await Promise.all([
    db.debitTransaction.groupBy({ by: ['jobId'], where: { ...where, type: DebitTxType.expense }, _sum: { amount: true } }),
    db.creditTransaction.groupBy({ by: ['jobId'], where, _sum: { amount: true } }),
  ]);
  const out = new Map<string, Prisma.Decimal>();
  for (const r of [...debit, ...credit]) {
    if (!r.jobId) continue;
    out.set(r.jobId, (out.get(r.jobId) ?? ZERO).plus(r._sum.amount ?? ZERO));
  }
  return out;
}

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  // ═════════════════════════ Clientes ═════════════════════════

  async clients(userId: string, db: Db = this.prisma): Promise<ClientsResponse> {
    const rows = await db.client.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
      include: {
        jobs: {
          select: { status: true, agreedAmount: true, payments: { select: { netAmount: true, subtotal: true, vat: true, isrWithheld: true, vatWithheld: true } } },
        },
      },
    });
    return {
      items: rows.map((c): Client => {
        let receivable = ZERO;
        for (const j of c.jobs) {
          if (j.status !== 'open') continue;
          receivable = receivable.plus(
            jobTotals({ agreed: j.agreedAmount, status: 'open', payments: j.payments.map((p) => ({ net: p.netAmount, breakdown: breakdownOf(p) })), costs: ZERO }).receivable,
          );
        }
        return {
          id: c.id,
          name: c.name,
          note: c.note,
          jobs_count: c.jobs.length,
          open_count: c.jobs.filter((j) => j.status === 'open').length,
          receivable: money(receivable),
          created_at: isoStr(c.createdAt)!,
        };
      }),
    };
  }

  private async client(userId: string, id: string, db: Db = this.prisma): Promise<Client> {
    const c = (await this.clients(userId, db)).items.find((x) => x.id === id);
    if (!c) throw notFound('Cliente no encontrado');
    return c;
  }

  private async uniqueName(db: Db, userId: string, name: string, exceptId?: string): Promise<void> {
    const dup = await db.client.findFirst({ where: { userId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (dup) throw validationError(`Ya existe un cliente llamado "${dup.name}"`);
  }

  async createClient(userId: string, dto: CreateClientDto): Promise<Client> {
    const name = dto.name.trim();
    if (!name) throw validationError('Indica el nombre del cliente');
    await this.uniqueName(this.prisma, userId, name);
    const c = await this.prisma.client.create({ data: { userId, name, note: dto.note?.trim() || null } });
    return this.client(userId, c.id);
  }

  async updateClient(userId: string, id: string, dto: UpdateClientDto): Promise<Client> {
    await this.client(userId, id);
    const data: Prisma.ClientUpdateInput = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw validationError('Indica el nombre del cliente');
      await this.uniqueName(this.prisma, userId, name, id);
      data.name = name;
    }
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    await this.prisma.client.update({ where: { id }, data });
    return this.client(userId, id);
  }

  async removeClient(userId: string, id: string): Promise<{ message: string }> {
    const c = await this.client(userId, id);
    if (c.jobs_count > 0) throw clientHasJobs();
    await this.prisma.client.delete({ where: { id } });
    return { message: 'Cliente eliminado' };
  }

  /** Cliente del trabajo: `client_id` (existente) o `client_name` (se busca sin distinguir mayúsculas o se crea). */
  private async resolveClient(db: Db, userId: string, clientId: string | null | undefined, clientName: string | undefined): Promise<string | null> {
    if (clientId) {
      const c = await db.client.findFirst({ where: { id: clientId, userId }, select: { id: true } });
      if (!c) throw notFound('Cliente no encontrado');
      return c.id;
    }
    const name = clientName?.trim();
    if (!name) return null;
    const found = await db.client.findFirst({ where: { userId, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (found) return found.id;
    return (await db.client.create({ data: { userId, name: name.slice(0, 100) } })).id;
  }

  // ═════════════════════════ Trabajos (lectura) ═════════════════════════

  private serialize(j: JobRow, costs: Prisma.Decimal, today: Date): Job {
    const t = jobTotals({ agreed: j.agreedAmount, status: j.status, payments: j.payments.map((p) => ({ net: p.netAmount, breakdown: paymentBreakdown(p) })), costs, refunds: j.refunds.map((r) => ({ amount: r.amount, income: r.incomeAmount })) });
    const open = j.status === 'open';
    const expected = allocateExpected(j.expectedPayments, t.covered);
    const items = expected.map((e) => ({
      id: e.id,
      due_date: dateStr(e.dueDate)!,
      amount: money(e.amount),
      remaining: money(open ? e.remaining : ZERO),
      overdue: open && e.remaining.gt(0) && e.dueDate.getTime() < today.getTime(),
    }));
    const next = items.find((e) => Number(e.remaining) > 0);
    return {
      id: j.id,
      client: j.client ? { id: j.client.id, name: j.client.name } : null,
      description: j.description,
      kind: j.kind,
      origin: j.origin,
      agreed_amount: money(j.agreedAmount),
      invoiced: j.invoiced,
      income_category: j.incomeCategory,
      date: dateStr(j.date)!,
      status: j.status,
      note: j.note,
      covered: money(t.covered),
      receivable: money(t.receivable),
      written_off: j.writtenOff ? money(j.writtenOff) : null,
      received: money(t.received),
      income: money(t.income),
      vat_payable: money(t.vatPayable),
      costs: money(t.costs),
      net_profit: money(t.netProfit),
      refunded: money(t.refunded),
      refund_state: t.refundState,
      refundable: money(t.refundable),
      payments_count: j.payments.length,
      next_expected: open && next ? { due_date: next.due_date, remaining: next.remaining, overdue: next.overdue } : null,
      expected_payments: items,
      collected_at: isoStr(j.collectedAt),
      cancelled_at: isoStr(j.cancelledAt),
      created_at: isoStr(j.createdAt)!,
    };
  }

  private serializePayment(p: JobRow['payments'][number]): JobPayment {
    const b = paymentBreakdown(p);
    const f = paymentFigures(p.netAmount, b);
    return {
      id: p.id,
      date: dateStr(p.date)!,
      account: ref(p.account),
      net_amount: money(p.netAmount),
      breakdown: b ? { subtotal: money(b.subtotal), vat: money(b.vat), isr_withheld: money(b.isrWithheld), vat_withheld: money(b.vatWithheld) } : null,
      covered: money(f.covered),
      vat_payable: money(f.vatPayable),
      income: money(f.income),
      description: p.debitTransactions[0]?.description ?? '',
      created_at: isoStr(p.createdAt)!,
    };
  }

  async list(userId: string, status: JobStatus | 'all' = 'all', now: Date = new Date(), db: Db = this.prisma, filters: JobFilters = {}): Promise<JobsResponse> {
    const today = civilToday(now);
    const origin = filters.origin === undefined ? undefined : cleanOrigin(filters.origin);
    const rows = await db.job.findMany({
      where: {
        userId,
        ...(status === 'all' ? {} : { status }),
        ...(filters.kind ? { kind: filters.kind } : {}),
        ...(filters.origin === undefined ? {} : { origin: origin === null ? null : { equals: origin, mode: 'insensitive' as const } }),
      },
      include: JOB_INCLUDE,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const costs = await costsByJob(db, userId, rows.map((r) => r.id));
    const items = rows.map((r) => this.serialize(r, costs.get(r.id) ?? ZERO, today));
    items.sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'));
    const open = items.filter((i) => i.status === 'open');
    return {
      items,
      totals: {
        receivable: money(open.reduce((a, i) => a.plus(i.receivable), ZERO)),
        open_count: open.length,
        overdue_count: open.reduce((a, i) => a + i.expected_payments.filter((e) => e.overdue).length, 0),
      },
      origins: await this.origins(db, userId),
    };
  }

  /** Orígenes ya usados (autocompletado), del uso más reciente al más antiguo; sin repetir mayúsculas. */
  async origins(db: Db, userId: string): Promise<string[]> {
    const rows = await db.job.groupBy({ by: ['origin'], where: { userId, origin: { not: null } }, _max: { createdAt: true } });
    rows.sort((a, b) => (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of rows) {
      const k = r.origin!.toLocaleLowerCase('es');
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(r.origin!);
    }
    return out;
  }

  /** Origen a guardar: limpio y con la forma ya escrita si existe (sin distinguir mayúsculas). `undefined` = no cambia. */
  private async resolveOrigin(db: Db, userId: string, raw: string | null | undefined): Promise<string | null | undefined> {
    if (raw === undefined) return undefined;
    const v = cleanOrigin(raw);
    if (!v) return null;
    const found = await db.job.findFirst({ where: { userId, origin: { equals: v, mode: 'insensitive' } }, orderBy: { createdAt: 'desc' }, select: { origin: true } });
    return found?.origin ?? v;
  }

  private async costItems(db: Db, userId: string, jobId: string): Promise<JobCost[]> {
    const [debit, credit] = await Promise.all([
      db.debitTransaction.findMany({
        where: { userId, jobId, type: DebitTxType.expense },
        include: { account: { select: { id: true, name: true, isSubAccount: true, parent: { select: { id: true, name: true } } } } },
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      }),
      db.creditTransaction.findMany({ where: { userId, jobId }, include: { card: { select: { id: true, name: true } } }, orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    // Un gasto que drenó sub + principal (PF1) son varias filas de UNA operación: un costo.
    const byOp = new Map<string, JobCost>();
    const out: JobCost[] = [];
    for (const r of debit) {
      const acc = r.account.isSubAccount && r.account.parent ? r.account.parent : { id: r.account.id, name: r.account.name };
      const key = r.operationId ?? r.id;
      const prev = byOp.get(key);
      if (prev) {
        prev.amount = money(Prisma.Decimal.add(prev.amount, r.amount));
        if (!r.account.isSubAccount) prev.id = r.id;
        continue;
      }
      const item: JobCost = { id: r.id, source: 'debit', date: dateStr(r.transactionDate)!, description: r.description, amount: money(r.amount), category: r.category, account: acc };
      byOp.set(key, item);
      out.push(item);
    }
    for (const r of credit) {
      out.push({ id: r.id, source: 'credit', date: dateStr(r.transactionDate)!, description: r.description, amount: money(r.amount), category: r.category, account: { id: r.card.id, name: r.card.name } });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  async detail(userId: string, id: string, now: Date = new Date(), db: Db = this.prisma): Promise<JobDetail> {
    const j = await db.job.findFirst({ where: { id, userId }, include: JOB_INCLUDE });
    if (!j) throw notFound('Trabajo no encontrado');
    const costs = (await costsByJob(db, userId, [id])).get(id) ?? ZERO;
    const closed = j.refunds.length ? await db.monthlyPeriod.findMany({ where: { userId, status: PeriodStatus.closed }, select: { startDate: true, endDate: true } }) : [];
    const inClosed = (d: Date) => closed.some((p) => p.startDate <= d && (p.endDate === null || p.endDate >= d));
    const refunds: JobRefund[] = j.refunds.map((r) => ({
      id: r.id,
      date: dateStr(r.date)!,
      account: ref(r.account),
      amount: money(r.amount),
      income: money(r.incomeAmount),
      vat_info: money(r.vatInfo),
      note: r.note,
      deletable: !inClosed(r.date) && r.account.archivedAt === null,
      created_at: isoStr(r.createdAt)!,
    }));
    return {
      ...this.serialize(j, costs, civilToday(now)),
      payments: j.payments.map((p) => this.serializePayment(p)),
      cost_items: await this.costItems(db, userId, id),
      refunds,
    };
  }

  /** Paquete del móvil: lista + clientes + detalle de los abiertos y de los de los últimos 90 días. */
  async syncSection(userId: string, now: Date = new Date()): Promise<JobsSyncSection> {
    const [list, clients] = await Promise.all([this.list(userId, 'all', now), this.clients(userId)]);
    const since = dateStr(addDays(civilToday(now), -89))!;
    const ids = list.items.filter((j) => j.status === 'open' || j.date >= since).map((j) => j.id);
    const details: Record<string, JobDetail> = {};
    for (const id of ids) details[id] = await this.detail(userId, id, now);
    return { list, clients, details };
  }

  // ═════════════════════════ Trabajos (escritura) ═════════════════════════

  private expectedRows(dto: JobExpectedPaymentDto[] | undefined, agreed: Prisma.Decimal, date: string): { dueDate: Date; amount: Prisma.Decimal }[] {
    const list = dto && dto.length ? dto : [{ due_date: date, amount: Number(agreed) }];
    const rows = list.map((e) => {
      if (!DATE.test(e.due_date)) throw validationError('due_date debe ser YYYY-MM-DD');
      return { dueDate: this.civil(e.due_date, 'due_date'), amount: cents(e.amount) };
    });
    const total = rows.reduce((a, r) => a.plus(r.amount), ZERO);
    if (!total.equals(agreed)) throw validationError(`La suma de los cobros esperados (${money(total)}) debe ser igual al monto acordado (${money(agreed)})`);
    return rows;
  }

  private civil(value: string, field: string): Date {
    try {
      return parseCivilDateOnly(value);
    } catch {
      throw validationError(`${field} no es una fecha válida`);
    }
  }

  private pastDate(value: string, field: string, now: Date): Date {
    const d = this.civil(value, field);
    if (d.getTime() > civilToday(now).getTime()) throw validationError('La fecha no puede ser futura');
    return d;
  }

  private async createJobInTx(tx: Tx, userId: string, dto: CreateJobDto): Promise<string> {
    const description = dto.description.trim();
    if (!description) throw validationError('Describe el trabajo');
    const agreed = cents(dto.agreed_amount);
    const date = this.civil(dto.date, 'date');
    const expected = this.expectedRows(dto.expected_payments, agreed, dto.date);
    const clientId = await this.resolveClient(tx, userId, dto.client_id, dto.client_name);
    const kind = dto.kind ?? JobKind.service;
    const origin = (await this.resolveOrigin(tx, userId, dto.origin)) ?? null;
    const j = await tx.job.create({
      data: {
        userId,
        clientId,
        description: description.slice(0, 255),
        kind,
        origin,
        agreedAmount: agreed,
        invoiced: dto.invoiced ?? false,
        incomeCategory: dto.income_category ?? (DEFAULT_SOURCE_BY_KIND[kind] as IncomeCategory),
        date,
        note: dto.note?.trim() || null,
        expectedPayments: { create: expected },
      },
    });
    return j.id;
  }

  async create(userId: string, dto: CreateJobDto, now: Date = new Date()): Promise<JobDetail> {
    const id = await this.prisma.$transaction((tx) => this.createJobInTx(tx, userId, dto));
    return this.detail(userId, id, now);
  }

  /** Trabajo bloqueado en la tx (dos cobros a la vez no rebasan el pendiente). */
  private async locked(tx: Tx, userId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${id} FOR UPDATE`;
    const j = await tx.job.findFirst({ where: { id, userId }, include: JOB_INCLUDE });
    if (!j) throw notFound('Trabajo no encontrado');
    const covered = jobTotals({ agreed: j.agreedAmount, status: j.status, payments: j.payments.map((p) => ({ net: p.netAmount, breakdown: paymentBreakdown(p) })), costs: ZERO }).covered;
    return { job: j, covered, pending: j.agreedAmount.minus(covered) };
  }

  async update(userId: string, id: string, dto: UpdateJobDto, now: Date = new Date()): Promise<JobDetail> {
    await this.prisma.$transaction(async (tx) => {
      const { job, covered } = await this.locked(tx, userId, id);
      const data: Prisma.JobUpdateInput = {};
      // Fase 11-2: tipo y origen son solo etiquetas: se corrigen también en cobrados y cancelados.
      if (dto.kind !== undefined) data.kind = dto.kind;
      const origin = await this.resolveOrigin(tx, userId, dto.origin);
      if (origin !== undefined) data.origin = origin;
      if (job.status !== 'open') {
        const other = Object.entries(dto).some(([k, v]) => v !== undefined && k !== 'kind' && k !== 'origin');
        if (other) throw jobNotOpen(job.status === 'collected' ? 'El trabajo ya está cobrado: solo se corrigen el tipo y el origen' : 'El trabajo está cancelado: solo se corrigen el tipo y el origen');
        await tx.job.update({ where: { id }, data });
        return;
      }
      if (dto.description !== undefined) {
        if (!dto.description.trim()) throw validationError('Describe el trabajo');
        data.description = dto.description.trim().slice(0, 255);
      }
      if (dto.note !== undefined) data.note = dto.note?.trim() || null;
      if (dto.date !== undefined) data.date = this.civil(dto.date, 'date');
      if (dto.client_id !== undefined) {
        data.client = dto.client_id === null ? { disconnect: true } : { connect: { id: (await this.resolveClient(tx, userId, dto.client_id, undefined))! } };
      }
      if (dto.invoiced !== undefined) {
        if (!dto.invoiced && job.payments.some((p) => paymentBreakdown(p))) throw validationError('Un cobro tiene desglose de factura: el trabajo no puede quedar sin factura');
        data.invoiced = dto.invoiced;
      }
      if (dto.income_category !== undefined && dto.income_category !== job.incomeCategory) {
        data.incomeCategory = dto.income_category;
        // La fuente del trabajo es la de sus cobros (Estadísticas por fuente).
        await tx.debitTransaction.updateMany({ where: { userId, jobId: id, jobPaymentId: { not: null } }, data: { incomeCategory: dto.income_category } });
      }
      const agreed = dto.agreed_amount !== undefined ? cents(dto.agreed_amount) : job.agreedAmount;
      if (agreed.lt(covered)) throw validationError(`El monto acordado no puede ser menor a lo ya cobrado (${money(covered)})`);
      if (dto.expected_payments !== undefined || !agreed.equals(job.agreedAmount)) {
        let input = dto.expected_payments;
        if (!input) {
          if (job.expectedPayments.length !== 1) throw validationError('El trabajo tiene varios cobros esperados: ajústalos junto con el monto acordado');
          input = [{ due_date: dateStr(job.expectedPayments[0]!.dueDate)!, amount: Number(agreed) }];
        }
        const rows = this.expectedRows(input, agreed, dateStr(job.date)!);
        await tx.jobExpectedPayment.deleteMany({ where: { jobId: id } });
        await tx.jobExpectedPayment.createMany({ data: rows.map((r) => ({ jobId: id, ...r })) });
        data.agreedAmount = agreed;
      }
      if (agreed.equals(covered)) {
        data.status = 'collected';
        data.collectedAt = now;
      }
      await tx.job.update({ where: { id }, data });
    });
    return this.detail(userId, id, now);
  }

  async cancel(userId: string, id: string, dto: CancelJobDto, now: Date = new Date()): Promise<JobDetail> {
    await this.prisma.$transaction(async (tx) => {
      const { job, pending } = await this.locked(tx, userId, id);
      if (job.status !== 'open') throw jobNotOpen();
      const note = dto.note?.trim();
      await tx.job.update({
        where: { id },
        data: { status: 'cancelled', cancelledAt: now, writtenOff: pending, ...(note ? { note: (job.note ? `${job.note} · ${note}` : note).slice(0, 500) } : {}) },
      });
    });
    return this.detail(userId, id, now);
  }

  async remove(userId: string, id: string): Promise<{ message: string }> {
    const j = await this.prisma.job.findFirst({ where: { id, userId }, select: { id: true } });
    if (!j) throw notFound('Trabajo no encontrado');
    const [payments, debit, credit] = await Promise.all([
      this.prisma.jobPayment.count({ where: { jobId: id } }),
      this.prisma.debitTransaction.count({ where: { jobId: id } }),
      this.prisma.creditTransaction.count({ where: { jobId: id } }),
    ]);
    if (payments + debit + credit > 0) throw jobHasMovements();
    await this.prisma.job.delete({ where: { id } });
    return { message: 'Trabajo eliminado' };
  }

  // ═════════════════════════ Cobros ═════════════════════════

  /** Registra el cobro en la tx del llamador (trabajo ya bloqueado y abierto). */
  private async addPaymentInTx(tx: Tx, userId: string, id: string, dto: CreateJobPaymentRequest, now: Date): Promise<void> {
    const { job, pending } = await this.locked(tx, userId, id);
    if (job.status !== 'open') throw jobNotOpen(job.status === 'collected' ? 'El trabajo ya está cobrado' : 'El trabajo está cancelado');
    const date = this.pastDate(dto.date, 'date', now);
    const net = cents(dto.net_amount);
    const b = wireBreakdown(dto.breakdown as JobPaymentBreakdownDto | null | undefined);
    if (b) {
      if (!job.invoiced) throw validationError('El desglose solo aplica a trabajos con factura');
      const err = breakdownError(net, b);
      if (err) throw validationError(err);
    }
    const f = paymentFigures(net, b);
    if (f.covered.gt(pending)) {
      throw amountExceedsPending(`El cobro cubre ${money(f.covered)} y lo pendiente del trabajo es ${money(pending)}`);
    }
    const operationId = randomUUID();
    const payment = await tx.jobPayment.create({
      data: {
        userId,
        jobId: id,
        accountId: dto.account_id,
        date,
        netAmount: net,
        subtotal: b?.subtotal ?? null,
        vat: b?.vat ?? null,
        isrWithheld: b?.isrWithheld ?? null,
        vatWithheld: b?.vatWithheld ?? null,
        operationId,
      },
    });
    const description = (dto.description?.trim() || `Cobro: ${job.description}`).slice(0, 255);
    // Ruta normal del depósito (cuenta activa, tope y sub-apartado); 404/409 si no aplica.
    await this.accounts.applyDepositInTx(tx, userId, dto.account_id, net, description, date, { category: null, incomeCategory: job.incomeCategory }, null, {
      operationId,
      jobId: id,
      jobPaymentId: payment.id,
    });
    if (pending.minus(f.covered).isZero()) await tx.job.update({ where: { id }, data: { status: 'collected', collectedAt: now } });
  }

  async addPayment(userId: string, id: string, dto: CreateJobPaymentRequest, idem?: IdempotencyScope, now: Date = new Date()): Promise<JobDetail> {
    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      await this.addPaymentInTx(tx, userId, id, dto, now);
      const body = await this.detail(userId, id, now, tx);
      await idem?.commit(tx, body);
      return body;
    });
  }

  /** Registro rápido de venta (servicio o artículo): trabajo + cobro en un paso (el acordado = lo que cubre el cobro → nace cobrado). Sin costo. */
  async quickSale(userId: string, dto: QuickSaleDto, idem?: IdempotencyScope, now: Date = new Date()): Promise<JobDetail> {
    const net = cents(dto.net_amount);
    const b = wireBreakdown(dto.breakdown);
    if (b && !dto.invoiced) throw validationError('El desglose solo aplica con factura');
    if (b) {
      const err = breakdownError(net, b);
      if (err) throw validationError(err);
    }
    this.pastDate(dto.date, 'date', now);
    const covered = paymentFigures(net, b).covered;
    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      const id = await this.createJobInTx(tx, userId, {
        client_id: dto.client_id,
        client_name: dto.client_name,
        description: dto.description,
        kind: dto.kind,
        origin: dto.origin,
        agreed_amount: Number(covered),
        invoiced: dto.invoiced ?? false,
        income_category: dto.income_category,
        date: dto.date,
      });
      await this.addPaymentInTx(tx, userId, id, { account_id: dto.account_id, date: dto.date, net_amount: dto.net_amount, breakdown: dto.breakdown ?? null, description: `${dto.kind === JobKind.item ? 'Venta' : 'Venta de servicio'}: ${dto.description.trim()}` }, now);
      const body = await this.detail(userId, id, now, tx);
      await idem?.commit(tx, body);
      return body;
    });
  }

  /** Borra un cobro: revierte su depósito (todas las filas) y quita el registro; un trabajo cobrado vuelve a abierto. */
  async removePayment(userId: string, jobId: string, paymentId: string, now: Date = new Date()): Promise<JobDetail> {
    await this.prisma.$transaction(async (tx) => {
      const { job } = await this.locked(tx, userId, jobId);
      if (job.status === 'cancelled') throw jobNotOpen('El trabajo está cancelado: sus cobros no se borran');
      const p = await tx.jobPayment.findFirst({ where: { id: paymentId, jobId, userId }, include: { account: { select: { archivedAt: true } } } });
      if (!p) throw notFound('Cobro no encontrado');
      // Fase 12-1: con devoluciones, el cobro ya no se corrige borrando (lo devuelto dejaría de cuadrar).
      if (job.refunds.length) throw jobNotOpen('El trabajo tiene devoluciones: bórralas antes de corregir sus cobros');
      if (p.account.archivedAt) throw accountArchived('La cuenta del cobro está archivada; restáurala para corregirlo');
      const closed = await tx.monthlyPeriod.findFirst({ where: { userId, status: PeriodStatus.closed, startDate: { lte: p.date }, endDate: { gte: p.date } } });
      if (closed) throw new ForbiddenException('Movimiento de periodo cerrado');
      const rows = await tx.debitTransaction.findMany({ where: { userId, jobPaymentId: p.id } });
      await this.accounts.revertOperationRows(tx, rows);
      await tx.jobPayment.delete({ where: { id: p.id } });
      if (job.status === 'collected') await tx.job.update({ where: { id: jobId }, data: { status: 'open', collectedAt: null } });
    });
    return this.detail(userId, jobId, now);
  }

  // ═════════════════════════ Devoluciones (Fase 12-1) ═════════════════════════

  /**
   * Devolución de un trabajo o venta COBRADO, por el total o una parte: salida de una cuenta (PF1)
   * ligada al trabajo. Resta del ingreso de su fuente en el mes de la devolución (Estadísticas no
   * reescribe meses pasados); con factura resta la parte proporcional y el IVA queda como dato.
   */
  async addRefund(userId: string, id: string, dto: CreateJobRefundDto, idem?: IdempotencyScope, now: Date = new Date()): Promise<JobDetail> {
    const amount = cents(dto.amount);
    if (amount.lte(0)) throw validationError('El monto debe ser mayor a 0');
    const date = this.pastDate(dto.date, 'date', now);
    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      const { job } = await this.locked(tx, userId, id);
      if (job.status !== 'collected') throw jobNotCollected();
      if (date.getTime() < job.date.getTime()) throw validationError('La devolución no puede ser anterior al trabajo');
      const closed = await tx.monthlyPeriod.findFirst({ where: { userId, status: PeriodStatus.closed, startDate: { lte: date }, endDate: { gte: date } }, select: { id: true } });
      if (closed) throw periodClosed('La fecha cae en un corte mensual cerrado: usa una fecha del periodo abierto');
      const t = jobTotals({ agreed: job.agreedAmount, status: job.status, payments: job.payments.map((p) => ({ net: p.netAmount, breakdown: paymentBreakdown(p) })), costs: ZERO });
      const refunded = job.refunds.reduce((a, r) => a.plus(r.amount), ZERO);
      const refundedIncome = job.refunds.reduce((a, r) => a.plus(r.incomeAmount), ZERO);
      const refundable = t.received.minus(refunded);
      if (amount.gt(refundable)) throw amountExceedsRefundable(`La devolución (${money(amount)}) supera lo que queda por devolver (${money(refundable)})`);
      const income = refundIncome(amount, { received: t.received, incomeGross: t.income, refunded, refundedIncome });
      const operationId = randomUUID();
      const note = dto.note?.trim() || null;
      const refund = await tx.jobRefund.create({
        data: { userId, jobId: id, accountId: dto.account_id, date, amount, incomeAmount: income, vatInfo: amount.minus(income), note: note?.slice(0, 255) ?? null, operationId },
      });
      const label = job.kind === JobKind.item ? 'Devolución de venta' : 'Devolución';
      // PF1 sobre la cuenta (activa; 404/409/400 si no aplica).
      await this.accounts.applyJobRefundInTx(tx, userId, dto.account_id, amount, `${label}: ${job.description}`.slice(0, 255), date, { jobId: id, jobRefundId: refund.id, operationId });
      const body = await this.detail(userId, id, now, tx);
      await idem?.commit(tx, body);
      return body;
    });
  }

  /** Borra una devolución (corregir = borrar y registrar): regresa el dinero a la cuenta. Solo fuera de un corte cerrado. */
  async removeRefund(userId: string, jobId: string, refundId: string, now: Date = new Date()): Promise<JobDetail> {
    await this.prisma.$transaction(async (tx) => {
      await this.locked(tx, userId, jobId);
      const r = await tx.jobRefund.findFirst({ where: { id: refundId, jobId, userId }, include: { account: { select: { archivedAt: true } } } });
      if (!r) throw notFound('Devolución no encontrada');
      if (r.account.archivedAt) throw accountArchived('La cuenta de la devolución está archivada; restáurala para corregirla');
      const closed = await tx.monthlyPeriod.findFirst({ where: { userId, status: PeriodStatus.closed, startDate: { lte: r.date }, endDate: { gte: r.date } }, select: { id: true } });
      if (closed) throw periodClosed('La devolución pertenece a un corte mensual cerrado: corrígela en el corte');
      const rows = await tx.debitTransaction.findMany({ where: { userId, jobRefundId: r.id } });
      await this.accounts.revertOperationRows(tx, rows);
      await tx.jobRefund.delete({ where: { id: r.id } });
    });
    return this.detail(userId, jobId, now);
  }

  // ═════════════════════════ Avisos ═════════════════════════

  /** Cobros esperados con pendiente que vencen HOY (alerta del panel, una vez por cobro esperado). */
  async dueAlerts(now: Date = new Date()): Promise<{ userId: string; key: string; title: string; message: string }[]> {
    const today = civilToday(now);
    const due = await this.prisma.jobExpectedPayment.findMany({ where: { dueDate: today, job: { status: 'open' } }, select: { id: true, job: { select: { id: true, userId: true } } } });
    const out: { userId: string; key: string; title: string; message: string }[] = [];
    const byUser = new Map<string, Set<string>>();
    for (const d of due) byUser.set(d.job.userId, (byUser.get(d.job.userId) ?? new Set()).add(d.job.id));
    for (const [userId, jobIds] of byUser) {
      const sent = new Set(
        (await this.prisma.notificationKey.findMany({ where: { userId, type: 'job_payment_due', referenceId: { in: due.map((d) => d.id) } }, select: { referenceId: true } })).map((s) => s.referenceId),
      );
      for (const jobId of jobIds) {
        const j = await this.detail(userId, jobId, now);
        for (const e of j.expected_payments) {
          if (e.due_date !== dateStr(today) || Number(e.remaining) <= 0 || sent.has(e.id)) continue;
          out.push({
            userId,
            key: e.id,
            title: `Cobro esperado: ${j.description}`.slice(0, 100),
            message: `${j.client ? `${j.client.name}: ` : ''}hoy vence un cobro de $${e.remaining}. Regístralo cuando llegue.`,
          });
        }
      }
    }
    return out;
  }

  /** Eventos del calendario de avisos locales (el día del cobro esperado, a la hora de Ajustes). */
  async scheduleEvents(userId: string, today: Date, days: number): Promise<ScheduledEvent[]> {
    const until = dateStr(addDays(today, days))!;
    const from = dateStr(today)!;
    const list = await this.list(userId, 'open', today);
    const out: ScheduledEvent[] = [];
    for (const j of list.items) {
      for (const e of j.expected_payments) {
        if (Number(e.remaining) <= 0 || e.due_date < from || e.due_date > until) continue;
        out.push({
          id: `job-due:${e.id}:${e.due_date}`,
          type: 'job_payment_due',
          date: e.due_date,
          title: `Cobro esperado: ${j.description}`.slice(0, 100),
          body: `${j.client ? `${j.client.name}: ` : ''}$${e.remaining} por cobrar. Regístralo cuando llegue.`,
          target: { screen: 'job', id: j.id },
          alert: { type: 'job_payment_due', reference_id: e.id }, // Fase 12-1
        });
      }
    }
    return out;
  }
}
