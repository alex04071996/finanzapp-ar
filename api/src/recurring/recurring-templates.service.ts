import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma, RecurringStatus, type IncomeCategory, type TransactionCategory } from '@prisma/client';
import type {
  RecurringPreviewResponse,
  RecurringTemplate,
  RecurringTemplateDetail,
  RecurringVariableStats,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { lastSixAverage } from '../budget/budget-compute';
import { NotificationsService } from '../notifications/notifications.service';
import { addDays, civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { accountArchived, cardArchived, notFound, validationError } from '../common/rejection';
import { isExpenseCategory, isIncomeCategory } from '../common/category-labels';
import { nextDates, type Rule } from './recurrence';
import { RECURRING_SOURCE_ARCHIVED, type RecurringSourceArchived } from './recurring.events';
import { RecurringOccurrencesService } from './recurring-occurrences.service';
import {
  OCCURRENCE_INCLUDE,
  ruleOf,
  serializeOccurrence,
  serializeTemplate,
  TEMPLATE_INCLUDE,
  type TemplateWithRefs,
} from './recurring.serializers';
import { CreateRecurringTemplateDto, RecurringPreviewDto, UpdateRecurringTemplateDto } from './dto/template.dto';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

function parseDate(v: string, field: string): Date {
  try {
    return parseCivilDateOnly(v);
  } catch {
    throw validationError(`${field} debe ser una fecha válida (YYYY-MM-DD)`);
  }
}

// Regla validada (frecuencia, intervalo y fin coherentes).
export function ruleFrom(input: {
  frequency: Rule['frequency'];
  interval_months?: number | null;
  start_date: string;
  end_type: Rule['endType'];
  end_date?: string | null;
  max_occurrences?: number | null;
}): Rule {
  const startDate = parseDate(input.start_date, 'start_date');
  const every = input.frequency === 'every_n_months';
  if (every && !input.interval_months) throw validationError('Indica cada cuántos meses (2 o más)');
  const rule: Rule = {
    frequency: input.frequency,
    intervalMonths: every ? input.interval_months! : null,
    startDate,
    endType: input.end_type,
    endDate: null,
    maxOccurrences: null,
  };
  if (input.end_type === 'date') {
    if (!input.end_date) throw validationError('Indica la fecha de fin');
    rule.endDate = parseDate(input.end_date, 'end_date');
    if (rule.endDate.getTime() < startDate.getTime()) throw validationError('La fecha de fin no puede ser anterior al inicio');
  }
  if (input.end_type === 'count') {
    if (!input.max_occurrences) throw validationError('Indica el número de repeticiones');
    rule.maxOccurrences = input.max_occurrences;
  }
  return rule;
}

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — plantillas recurrentes: CRUD, pausa/reanudación, vista previa
// de fechas y pausa automática cuando su cuenta o tarjeta se archiva.
// ─────────────────────────────────────────────────────────────────────────

// Fase 9-1: la plantilla de pago de un préstamo sigue su tabla; se gestiona desde Préstamos.
const LOAN_MANAGED = 'Esta plantilla es el pago de un préstamo: se gestiona desde Préstamos';
const RENT_MANAGED = 'Esta plantilla es la renta de un inmueble: se gestiona desde su contrato (Inversiones → Inmuebles)'; // Fase 10a-2
@Injectable()
export class RecurringTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly occurrences: RecurringOccurrencesService,
  ) {}

  private async pendingCounts(userId: string): Promise<Map<string, number>> {
    const rows = await this.prisma.recurringOccurrence.groupBy({
      by: ['templateId'],
      where: { userId, status: 'por_confirmar' },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.templateId, r._count._all]));
  }

  private async owned(userId: string, id: string): Promise<TemplateWithRefs> {
    const t = await this.prisma.recurringTemplate.findFirst({ where: { id, userId, archivedAt: null }, include: TEMPLATE_INCLUDE });
    if (!t) throw notFound('Plantilla no encontrada');
    return t;
  }

  async list(userId: string, now = new Date()): Promise<RecurringTemplate[]> {
    const today = civilToday(now);
    const [rows, counts] = await Promise.all([
      this.prisma.recurringTemplate.findMany({
        where: { userId, archivedAt: null },
        include: TEMPLATE_INCLUDE,
        orderBy: [{ status: 'asc' }, { description: 'asc' }],
      }),
      this.pendingCounts(userId),
    ]);
    return rows.map((t) => serializeTemplate(t, today, counts.get(t.id) ?? 0));
  }

  async detail(userId: string, id: string, now = new Date()): Promise<RecurringTemplateDetail> {
    const t = await this.owned(userId, id);
    const today = civilToday(now);
    const occs = await this.prisma.recurringOccurrence.findMany({
      where: { templateId: id },
      include: OCCURRENCE_INCLUDE,
      orderBy: { dueDate: 'desc' },
      take: 60,
    });
    const pending = occs.filter((o) => o.status === 'por_confirmar').length;
    return {
      ...serializeTemplate(t, today, pending),
      occurrences: occs.map(serializeOccurrence),
      variable_stats: t.amount === null ? await this.variableStats(id) : null,
    };
  }

  // Servicios de monto variable: último, promedio de los últimos 6, mínimo y máximo
  // (sobre todos los montos registrados).
  private async variableStats(templateId: string): Promise<RecurringVariableStats | null> {
    const rows = await this.prisma.recurringOccurrence.findMany({
      where: { templateId, status: { in: ['confirmada', 'registrada_auto'] }, amount: { not: null } },
      orderBy: { dueDate: 'desc' },
      select: { amount: true },
    });
    if (!rows.length) return null;
    const amounts = rows.map((r) => r.amount!);
    // Misma regla que el comprometido estimado del presupuesto (Fase 8a-2).
    const avg = lastSixAverage(amounts)!;
    const min = amounts.reduce((a, b) => (b.lessThan(a) ? b : a));
    const max = amounts.reduce((a, b) => (b.greaterThan(a) ? b : a));
    return { count: amounts.length, last: amounts[0]!.toFixed(2), avg_last_6: avg.toFixed(2), min: min.toFixed(2), max: max.toFixed(2) };
  }

  // Valida el estado completo (creación o resultado de una edición) y devuelve los
  // datos para Prisma. Las cuentas son principales y activas; la tarjeta, activa.
  private async normalize(userId: string, v: CreateRecurringTemplateDto) {
    const rule = ruleFrom(v);
    const kind = v.kind;
    // Fase 8b-1: aportación VIRTUAL a una meta activa; sin cuenta, tarjeta ni categoría.
    if (kind === 'plan_contribution') {
      if (!v.plan_id) throw validationError('Elige la meta');
      if (v.account_id || v.to_account_id || v.card_id || v.category || v.cashback_percentage != null) {
        throw validationError('Una aportación a meta no lleva cuenta, tarjeta ni categoría');
      }
      const plan = await this.prisma.plan.findFirst({ where: { id: v.plan_id, userId } });
      if (!plan) throw notFound('Meta no encontrada');
      if (plan.status !== 'active') throw validationError('La meta ya no está activa');
    } else if (v.plan_id) {
      throw validationError('Solo una aportación a meta lleva plan_id');
    }
    const needsAccount = kind !== 'credit_purchase' && kind !== 'plan_contribution';
    if (needsAccount && !v.account_id) throw validationError('Elige la cuenta');
    if (kind === 'transfer' && !v.to_account_id) throw validationError('Elige la cuenta destino');
    if (kind === 'transfer' && v.account_id === v.to_account_id) throw validationError('La cuenta origen y destino deben ser distintas');
    if (kind === 'credit_purchase' && !v.card_id) throw validationError('Elige la tarjeta');
    for (const id of [needsAccount ? v.account_id : null, kind === 'transfer' ? v.to_account_id : null]) {
      if (!id) continue;
      const a = await this.prisma.debitAccount.findFirst({ where: { id, userId, isSubAccount: false } });
      if (!a) throw notFound('Cuenta no encontrada');
      if (a.archivedAt) throw accountArchived(`La cuenta "${a.name}" está archivada`);
    }
    if (kind === 'credit_purchase') {
      const c = await this.prisma.creditCard.findFirst({ where: { id: v.card_id!, userId } });
      if (!c) throw notFound('Tarjeta no encontrada');
      if (c.archivedAt) throw cardArchived(`La tarjeta "${c.name}" está archivada`);
    }
    let category: TransactionCategory | null = null;
    let incomeCategory: IncomeCategory | null = null;
    if (v.category) {
      if (kind === 'debit_deposit') {
        if (!isIncomeCategory(v.category)) throw validationError('Un depósito lleva una categoría de ingreso');
        incomeCategory = v.category as IncomeCategory;
      } else if (kind === 'transfer') {
        throw validationError('Un traspaso no lleva categoría');
      } else {
        if (!isExpenseCategory(v.category)) throw validationError('Un gasto o compra lleva una categoría de gasto');
        category = v.category as TransactionCategory;
      }
    }
    if (v.cashback_percentage != null && kind !== 'credit_purchase') throw validationError('El cashback solo aplica a compras con tarjeta');
    if (v.amount === undefined) throw validationError('Indica el monto o márcalo como variable (null)');
    if (v.mode === 'auto' && v.amount === null) throw validationError('El registro automático solo aplica a montos fijos');
    return {
      kind,
      accountId: needsAccount ? v.account_id! : null,
      toAccountId: kind === 'transfer' ? v.to_account_id! : null,
      cardId: kind === 'credit_purchase' ? v.card_id! : null,
      planId: kind === 'plan_contribution' ? v.plan_id! : null,
      description: v.description.trim(),
      amount: v.amount === null ? null : D(v.amount),
      category,
      incomeCategory,
      cashbackPercentage: v.cashback_percentage == null ? null : D(v.cashback_percentage),
      frequency: rule.frequency,
      intervalMonths: rule.intervalMonths,
      startDate: rule.startDate,
      endType: rule.endType,
      endDate: rule.endDate,
      maxOccurrences: rule.maxOccurrences,
      mode: v.mode,
    };
  }

  async create(userId: string, dto: CreateRecurringTemplateDto, now = new Date()): Promise<RecurringTemplate> {
    const data = await this.normalize(userId, dto);
    const today = civilToday(now);
    // Sin ocurrencias anteriores a la creación (decisión 8a-1): se genera desde hoy.
    const t = await this.prisma.recurringTemplate.create({
      data: { ...data, userId, generatedThrough: addDays(today, -1) },
      include: TEMPLATE_INCLUDE,
    });
    await this.occurrences.generateTemplate(t, today);
    return this.serialize(userId, t.id, today);
  }

  async update(userId: string, id: string, dto: UpdateRecurringTemplateDto, now = new Date()): Promise<RecurringTemplate> {
    const t = await this.owned(userId, id);
    if (t.kind === 'loan_payment') throw validationError(LOAN_MANAGED); // Fase 9-1
    if (t.rentalContractId) throw validationError(RENT_MANAGED); // Fase 10a-2
    const cur: CreateRecurringTemplateDto = {
      kind: t.kind,
      account_id: t.accountId ?? undefined,
      to_account_id: t.toAccountId ?? undefined,
      card_id: t.cardId ?? undefined,
      plan_id: t.planId ?? undefined,
      description: t.description,
      amount: t.amount === null ? null : t.amount.toNumber(),
      category: t.category ?? t.incomeCategory ?? null,
      cashback_percentage: t.cashbackPercentage?.toNumber() ?? null,
      frequency: t.frequency,
      interval_months: t.intervalMonths,
      start_date: dateStr(t.startDate),
      end_type: t.endType,
      end_date: dateStr(t.endDate),
      max_occurrences: t.maxOccurrences,
      mode: t.mode,
    };
    const merged = { ...cur, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) } as CreateRecurringTemplateDto;
    const data = await this.normalize(userId, merged);
    const today = civilToday(now);
    const updated = await this.prisma.recurringTemplate.update({ where: { id }, data, include: TEMPLATE_INCLUDE });
    await this.occurrences.generateTemplate(updated, today);
    return this.serialize(userId, id, today);
  }

  async pause(userId: string, id: string, now = new Date()): Promise<RecurringTemplate> {
    await this.owned(userId, id);
    await this.prisma.recurringTemplate.update({ where: { id }, data: { status: RecurringStatus.paused, pausedReason: null } });
    return this.serialize(userId, id, civilToday(now));
  }

  // Reanudar: las fechas del periodo pausado NO se recuperan (decisión 8a-1).
  async resume(userId: string, id: string, now = new Date()): Promise<RecurringTemplate> {
    const t = await this.owned(userId, id);
    if (t.account?.archivedAt || t.toAccount?.archivedAt) throw accountArchived('La cuenta de la plantilla está archivada; elige otra antes de reanudar');
    if (t.card?.archivedAt) throw cardArchived('La tarjeta de la plantilla está archivada; elige otra antes de reanudar');
    const today = civilToday(now);
    const updated = await this.prisma.recurringTemplate.update({
      where: { id },
      data: { status: RecurringStatus.active, pausedReason: null, generatedThrough: addDays(today, -1) },
      include: TEMPLATE_INCLUDE,
    });
    await this.occurrences.generateTemplate(updated, today);
    return this.serialize(userId, id, today);
  }

  // Eliminar: sin historial se borra; con ocurrencias se ARCHIVA (se conserva el
  // vínculo de sus movimientos) y sus pendientes quedan omitidas.
  async remove(userId: string, id: string): Promise<{ message: string; archived: boolean }> {
    const owned = await this.owned(userId, id);
    if (owned.kind === 'loan_payment') throw validationError(LOAN_MANAGED); // Fase 9-1
    if (owned.rentalContractId) throw validationError(RENT_MANAGED); // Fase 10a-2
    const count = await this.prisma.recurringOccurrence.count({ where: { templateId: id } });
    if (!count) {
      await this.prisma.recurringTemplate.delete({ where: { id } });
      return { message: 'Plantilla eliminada', archived: false };
    }
    await this.prisma.$transaction([
      this.prisma.recurringOccurrence.updateMany({
        where: { templateId: id, status: 'por_confirmar' },
        data: { status: 'omitida', resolvedAt: new Date(), failureCode: null, failureMessage: null },
      }),
      this.prisma.recurringTemplate.update({
        where: { id },
        data: { archivedAt: new Date(), status: RecurringStatus.paused, pausedReason: 'Eliminada' },
      }),
    ]);
    return { message: 'Plantilla eliminada (su historial se conserva)', archived: true };
  }

  preview(dto: RecurringPreviewDto, now = new Date()): RecurringPreviewResponse {
    const rule = ruleFrom(dto);
    const from = dto.from ? parseDate(dto.from, 'from') : civilToday(now);
    return { dates: nextDates(rule, from, dto.count ?? 5).map((d) => dateStr(d)) };
  }

  private async serialize(userId: string, id: string, today: Date): Promise<RecurringTemplate> {
    const t = await this.prisma.recurringTemplate.findUniqueOrThrow({ where: { id }, include: TEMPLATE_INCLUDE });
    const pending = await this.prisma.recurringOccurrence.count({ where: { templateId: id, status: 'por_confirmar' } });
    void userId;
    return serializeTemplate(t, today, pending);
  }

  // Cuenta o tarjeta archivada → sus plantillas activas se pausan con alerta.
  @OnEvent(RECURRING_SOURCE_ARCHIVED, { async: true, promisify: true })
  async onSourceArchived(evt: RecurringSourceArchived): Promise<number> {
    const where: Prisma.RecurringTemplateWhereInput = {
      userId: evt.userId,
      status: RecurringStatus.active,
      archivedAt: null,
      OR: evt.cardId ? [{ cardId: evt.cardId }] : [{ accountId: evt.accountId }, { toAccountId: evt.accountId }],
    };
    const templates = await this.prisma.recurringTemplate.findMany({ where });
    const reason = `"${evt.name}" se archivó`;
    for (const t of templates) {
      await this.prisma.recurringTemplate.update({ where: { id: t.id }, data: { status: RecurringStatus.paused, pausedReason: reason } });
      await this.notifications.send({
        userId: evt.userId,
        type: 'recurring_paused',
        title: `Recurrente pausado: ${t.description}`.slice(0, 100),
        message: `Se pausó porque ${reason}. Elige otra cuenta o tarjeta y reanúdalo.`,
        referenceId: t.id,
        referenceType: 'recurring_template',
      });
    }
    return templates.length;
  }
}

export { ruleOf };
