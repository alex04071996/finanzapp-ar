import { Injectable } from '@nestjs/common';
import { Prisma, type Plan as PlanRow } from '@prisma/client';
import type {
  CreatePlanRequest,
  Plan,
  PlanContribution,
  PlanDetail,
  PlansResponse,
  PlansSummary,
  UpdatePlanRequest,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr, isoStr } from '../common/serialize';
import { notFound, planHasContributions, validationError } from '../common/rejection';
import { DEC_ZERO, dec, money, pctOf, purchaseOptions, suggestion } from './plans-compute';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — metas de ahorro y compras planificadas. Apartados VIRTUALES: las
// aportaciones no tocan cuentas, presupuesto, Estadísticas ni el feed.
// "Disponible sin comprometer" = saldo de débito (todas las cuentas activas, como
// el KPI del Resumen) − Σ apartado de los planes ACTIVOS. Cerrar o cancelar
// libera el apartado y pausa sus aportaciones recurrentes.
// ─────────────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type PlanWithLinks = PlanRow & {
  creditTransaction: { id: string; description: string; amount: Prisma.Decimal; transactionDate: Date } | null;
  debitTransaction: { id: string; description: string; amount: Prisma.Decimal; transactionDate: Date } | null;
  templates: { id: string }[];
};
const INCLUDE = {
  creditTransaction: { select: { id: true, description: true, amount: true, transactionDate: true } },
  debitTransaction: { select: { id: true, description: true, amount: true, transactionDate: true } },
  templates: { where: { archivedAt: null }, select: { id: true } },
} as const;

@Injectable()
export class PlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────── consulta ─────────────

  async list(userId: string, now: Date = new Date()): Promise<PlansResponse> {
    const today = civilToday(now);
    const plans = await this.prisma.plan.findMany({
      where: { userId },
      include: INCLUDE,
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const stats = await this.contributionStats(userId, today);
    const items = plans.map((p) => this.serialize(p, stats.get(p.id), today));
    const order = { active: 0, done: 1, cancelled: 2 } as const;
    items.sort((a, b) => order[a.status] - order[b.status] || (a.status === 'active' ? a.priority - b.priority : (b.completed_at ?? b.cancelled_at ?? '').localeCompare(a.completed_at ?? a.cancelled_at ?? '')));
    return { items, summary: await this.summary(userId, items) };
  }

  async detail(userId: string, id: string, now: Date = new Date()): Promise<PlanDetail> {
    const today = civilToday(now);
    const p = await this.owned(userId, id);
    const stats = await this.contributionStats(userId, today, id);
    const rows = await this.prisma.planContribution.findMany({
      where: { planId: id },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { occurrence: { select: { id: true, templateId: true } } },
    });
    const contributions: PlanContribution[] = rows.map((c) => ({
      id: c.id,
      date: dateStr(c.date),
      amount: money(c.amount),
      note: c.note,
      recurring: c.occurrence ? { template_id: c.occurrence.templateId, occurrence_id: c.occurrence.id } : null,
      created_at: isoStr(c.createdAt),
    }));
    return { ...this.serialize(p, stats.get(id), today), contributions, purchase_options: purchaseOptions(p.targetAmount) };
  }

  /** Saldo de débito (todas las cuentas activas, = KPI del Resumen) − apartado de los activos. */
  async summary(userId: string, items?: Plan[]): Promise<PlansSummary> {
    const [agg, list] = await Promise.all([
      this.prisma.debitAccount.aggregate({ where: { userId, archivedAt: null }, _sum: { currentBalance: true } }),
      items ? Promise.resolve(items) : this.list(userId).then((r) => r.items),
    ]);
    const balance = agg._sum.currentBalance ?? DEC_ZERO;
    const reserved = list.filter((p) => p.status === 'active').reduce((a, p) => a.plus(Prisma.Decimal.max(DEC_ZERO, dec(p.saved))), DEC_ZERO);
    return {
      debit_balance: money(balance),
      reserved: money(reserved),
      available_uncommitted: money(balance.minus(reserved)),
      overcommitted: reserved.gt(balance),
    };
  }

  /** Por plan: Σ aportaciones, conteo y Σ de los 3 meses calendario previos al actual. */
  private async contributionStats(userId: string, today: Date, planId?: string) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 3, 1));
    const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
    const rows = await this.prisma.$queryRaw<{ plan_id: string; saved: string; n: bigint; last3: string }[]>`
      SELECT plan_id, sum(amount)::text AS saved, count(*) AS n,
             coalesce(sum(amount) FILTER (WHERE date BETWEEN ${first}::date AND ${last}::date), 0)::text AS last3
        FROM plan_contributions
       WHERE user_id = ${userId} ${planId ? Prisma.sql`AND plan_id = ${planId}` : Prisma.empty}
       GROUP BY plan_id`;
    return new Map(rows.map((r) => [r.plan_id, { saved: dec(r.saved), count: Number(r.n), last3: dec(r.last3) }]));
  }

  private serialize(p: PlanWithLinks, s: { saved: Prisma.Decimal; count: number; last3: Prisma.Decimal } | undefined, today: Date): Plan {
    const saved = s?.saved ?? DEC_ZERO;
    const link = p.creditTransaction
      ? { source: 'credit' as const, ...p.creditTransaction }
      : p.debitTransaction
        ? { source: 'debit' as const, ...p.debitTransaction }
        : null;
    return {
      id: p.id,
      kind: p.kind,
      name: p.name,
      target_amount: money(p.targetAmount),
      target_date: dateStr(p.targetDate),
      priority: p.priority,
      status: p.status,
      note: p.note,
      saved: money(saved),
      remaining: money(Prisma.Decimal.max(DEC_ZERO, p.targetAmount.minus(saved))),
      pct: pctOf(saved, p.targetAmount),
      suggestion: suggestion({ target: p.targetAmount, saved, targetDate: p.targetDate, today, last3Net: s?.last3 ?? DEC_ZERO }),
      movement: link
        ? { source: link.source, id: link.id, description: link.description, amount: money(link.amount), date: dateStr(link.transactionDate) }
        : null,
      contributions_count: s?.count ?? 0,
      recurring_template_ids: p.templates.map((t) => t.id),
      completed_at: isoStr(p.completedAt),
      cancelled_at: isoStr(p.cancelledAt),
      created_at: isoStr(p.createdAt),
    };
  }

  private async owned(userId: string, id: string): Promise<PlanWithLinks> {
    const p = await this.prisma.plan.findFirst({ where: { id, userId }, include: INCLUDE });
    if (!p) throw notFound('Meta no encontrada');
    return p;
  }

  // ───────────── gestión ─────────────

  async create(userId: string, dto: CreatePlanRequest, now: Date = new Date()): Promise<PlanDetail> {
    const name = dto.name.trim();
    if (!name) throw validationError('El nombre es obligatorio');
    const targetDate = this.parseTargetDate(dto.target_date, now);
    const max = await this.prisma.plan.aggregate({ where: { userId, status: 'active' }, _max: { priority: true } });
    const p = await this.prisma.plan.create({
      data: {
        userId,
        kind: dto.kind,
        name,
        targetAmount: dec(dto.target_amount),
        targetDate,
        note: dto.note?.trim() || null,
        priority: (max._max.priority ?? -1) + 1,
      },
    });
    return this.detail(userId, p.id, now);
  }

  async update(userId: string, id: string, dto: UpdatePlanRequest, now: Date = new Date()): Promise<PlanDetail> {
    await this.owned(userId, id);
    const data: Prisma.PlanUpdateInput = {};
    if (dto.name !== undefined) {
      if (!dto.name.trim()) throw validationError('El nombre es obligatorio');
      data.name = dto.name.trim();
    }
    if (dto.target_amount !== undefined) data.targetAmount = dec(dto.target_amount);
    if (dto.target_date !== undefined) data.targetDate = this.parseTargetDate(dto.target_date, now);
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    await this.prisma.plan.update({ where: { id }, data });
    return this.detail(userId, id, now);
  }

  private parseTargetDate(v: string | null | undefined, _now: Date): Date | null {
    if (v === null || v === undefined || v === '') return null;
    if (!DATE.test(v)) throw validationError('target_date debe ser YYYY-MM-DD');
    return parseCivilDateOnly(v);
  }

  /** Solo sin aportaciones; sus plantillas sin ocurrencias se borran con él. */
  async remove(userId: string, id: string): Promise<void> {
    await this.owned(userId, id);
    await this.prisma.$transaction(async (tx) => {
      if ((await tx.planContribution.count({ where: { planId: id } })) > 0) throw planHasContributions();
      const templates = await tx.recurringTemplate.findMany({ where: { planId: id }, select: { id: true, _count: { select: { occurrences: true } } } });
      if (templates.some((t) => t._count.occurrences > 0)) throw planHasContributions();
      await tx.recurringTemplate.deleteMany({ where: { planId: id } });
      await tx.plan.delete({ where: { id } });
    });
  }

  /** Prioridad manual de los activos (los ids que falten conservan su orden, después). */
  async reorder(userId: string, ids: string[], now: Date = new Date()): Promise<PlansResponse> {
    const active = await this.prisma.plan.findMany({ where: { userId, status: 'active' }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
    const known = new Set(active.map((p) => p.id));
    if (ids.some((i) => !known.has(i))) throw validationError('Solo se ordenan metas activas propias');
    const order = [...new Set(ids), ...active.map((p) => p.id).filter((i) => !ids.includes(i))];
    await this.prisma.$transaction(order.map((id, priority) => this.prisma.plan.update({ where: { id }, data: { priority } })));
    return this.list(userId, now);
  }

  // ───────────── aportaciones ─────────────

  async contribute(userId: string, id: string, dto: { amount: number; date: string; note?: string | null }, now: Date = new Date()): Promise<PlanDetail> {
    if (!DATE.test(dto.date)) throw validationError('date debe ser YYYY-MM-DD');
    const date = parseCivilDateOnly(dto.date);
    if (date.getTime() > civilToday(now).getTime()) throw validationError('La fecha no puede ser futura');
    const amount = dec(dto.amount);
    if (amount.isZero()) throw validationError('El monto no puede ser 0');
    await this.prisma.$transaction(async (tx) => {
      await this.lockActive(tx, userId, id);
      if (amount.lt(0)) {
        const saved = (await tx.planContribution.aggregate({ where: { planId: id }, _sum: { amount: true } }))._sum.amount ?? DEC_ZERO;
        if (saved.plus(amount).lt(0)) throw validationError(`El retiro supera lo apartado (${money(saved)})`);
      }
      await tx.planContribution.create({ data: { userId, planId: id, date, amount, note: dto.note?.trim() || null } });
    });
    return this.detail(userId, id, now);
  }

  /** Deshacer una aportación manual (las de una recurrente se quedan: su ocurrencia ya está resuelta). */
  async removeContribution(userId: string, id: string, contributionId: string, now: Date = new Date()): Promise<PlanDetail> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockActive(tx, userId, id);
      const c = await tx.planContribution.findFirst({ where: { id: contributionId, planId: id, userId } });
      if (!c) throw notFound('Aportación no encontrada');
      if (c.recurringOccurrenceId) throw validationError('Se registró desde una aportación recurrente: no se puede deshacer aquí');
      const saved = (await tx.planContribution.aggregate({ where: { planId: id }, _sum: { amount: true } }))._sum.amount ?? DEC_ZERO;
      if (saved.minus(c.amount).lt(0)) throw validationError('Deshacerla dejaría el apartado en negativo');
      await tx.planContribution.delete({ where: { id: c.id } });
    });
    return this.detail(userId, id, now);
  }

  private async lockActive(tx: Tx, userId: string, id: string): Promise<void> {
    const [row] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM plans WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`;
    if (!row) throw notFound('Meta no encontrada');
    if (row.status !== 'active') throw validationError('La meta ya no está activa');
  }

  // ───────────── estado ─────────────

  /** Cumplida (ahorro) o compra cerrada, opcionalmente vinculada al movimiento real. Libera el apartado. */
  async complete(userId: string, id: string, movement: { source: 'credit' | 'debit'; id: string } | null | undefined, now: Date = new Date()): Promise<PlanDetail> {
    const p = await this.owned(userId, id);
    if (p.status !== 'active') throw validationError('La meta ya está cerrada');
    let link: { creditTransactionId?: string; debitTransactionId?: string } = {};
    if (movement) {
      if (movement.source === 'credit') {
        const t = await this.prisma.creditTransaction.findFirst({ where: { id: movement.id, userId } });
        if (!t) throw notFound('Compra no encontrada');
        link = { creditTransactionId: t.id };
      } else {
        const t = await this.prisma.debitTransaction.findFirst({ where: { id: movement.id, userId, type: 'expense' } });
        if (!t) throw notFound('Gasto no encontrado');
        link = { debitTransactionId: t.id };
      }
    }
    await this.prisma.plan.update({ where: { id }, data: { status: 'done', completedAt: now, ...link } });
    await this.pauseTemplates(userId, p, `"${p.name}" ya está ${p.kind === 'purchase' ? 'comprada' : 'cumplida'}`);
    return this.detail(userId, id, now);
  }

  async cancel(userId: string, id: string, now: Date = new Date()): Promise<PlanDetail> {
    const p = await this.owned(userId, id);
    if (p.status !== 'active') throw validationError('La meta ya está cerrada');
    await this.prisma.plan.update({ where: { id }, data: { status: 'cancelled', cancelledAt: now } });
    await this.pauseTemplates(userId, p, `"${p.name}" se canceló`);
    return this.detail(userId, id, now);
  }

  /** Vuelve a activa (al final de la prioridad). Sus recurrentes siguen pausadas: se reanudan en Recurrentes. */
  async reactivate(userId: string, id: string, now: Date = new Date()): Promise<PlanDetail> {
    const p = await this.owned(userId, id);
    if (p.status === 'active') return this.detail(userId, id, now);
    const max = await this.prisma.plan.aggregate({ where: { userId, status: 'active' }, _max: { priority: true } });
    await this.prisma.plan.update({
      where: { id },
      data: { status: 'active', completedAt: null, cancelledAt: null, creditTransactionId: null, debitTransactionId: null, priority: (max._max.priority ?? -1) + 1 },
    });
    return this.detail(userId, id, now);
  }

  private async pauseTemplates(userId: string, p: PlanRow, reason: string): Promise<void> {
    const paused = await this.prisma.recurringTemplate.updateMany({
      where: { userId, planId: p.id, status: 'active', archivedAt: null },
      data: { status: 'paused', pausedReason: reason.slice(0, 200) },
    });
    if (paused.count > 0) {
      await this.notifications.send({
        userId,
        type: 'recurring_paused',
        title: `Aportación pausada: ${p.name}`.slice(0, 100),
        message: `${reason}; ${paused.count === 1 ? 'su aportación recurrente quedó pausada' : `sus ${paused.count} aportaciones recurrentes quedaron pausadas`}.`,
        referenceId: p.id,
        referenceType: 'plan',
      });
    }
  }
}
