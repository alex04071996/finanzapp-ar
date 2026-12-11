import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  BudgetAlertLevel,
  BudgetCommittedItem,
  BudgetKey,
  BudgetLine,
  BudgetMonthResponse,
  BudgetUnlimitedLine,
  StatsExpenseKey,
  TransactionCategory,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { StatsService } from '../stats/stats.service';
import { addMonths, emptyAgg, monthEnd, monthStart, MONTH_RE } from '../stats/stats-compute';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { validationError } from '../common/rejection';
import { CATEGORY_LABELS } from '../common/category-labels';
import { datesBetween } from '../recurring/recurrence';
import { ruleOf } from '../recurring/recurring.serializers';
import { templateAmounts } from '../recurring/template-amounts';
import {
  BUDGET_KEYS,
  DEC_ZERO,
  EXPENSE_CATEGORIES,
  baseLimitFor,
  buildLine,
  dec,
  isBudgetKey,
  levelsReached,
  moneyText,
  type BaseVersion,
} from './budget-compute';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — presupuesto mensual.
//  - Gastado: los MISMOS agregados de Estadísticas (StatsService.aggregates →
//    stats-sql.ts), sin duplicar la definición.
//  - Comprometido: recurrentes de gasto (gasto de débito y compra) en lo que
//    resta del mes: ocurrencias por confirmar del mes + fechas aún no generadas
//    desde hoy hasta fin de mes (plantillas activas). Fijo → su monto; variable →
//    promedio de sus últimos 6 pagos ("estimado"); sin historial → no suma.
//  - Límite: ajuste del mes o, si no hay, la versión del base que rige ese mes.
//  - Umbrales 80 % / 100 % / rebasado sobre el gastado, una sola vez por
//    (mes, key, nivel) — `budget_alerts_sent`; varios a la vez → una alerta.
// ─────────────────────────────────────────────────────────────────────────

const MAX_FUTURE_MONTHS = 12;
const LEVEL_TITLE: Record<BudgetAlertLevel, (name: string, pct: number) => string> = {
  p80: (n, p) => `Presupuesto: ${n} al ${p} %`,
  p100: (n) => `Presupuesto: ${n} llegó al límite`,
  over: (n) => `Presupuesto rebasado: ${n}`,
};

const keyName = (k: BudgetKey | StatsExpenseKey): string =>
  k === 'GLOBAL' ? 'Global' : k === 'NONE' ? 'Sin categoría' : ((CATEGORY_LABELS as Record<string, string>)[k] ?? k);

interface Committed {
  byKey: Map<StatsExpenseKey, { total: Prisma.Decimal; estimated: Prisma.Decimal }>;
  items: BudgetCommittedItem[];
  unestimated: BudgetMonthResponse['unestimated'];
}

@Injectable()
export class BudgetService {
  private readonly logger = new Logger(BudgetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: StatsService,
    private readonly notifications: NotificationsService,
    private readonly config: InstanceConfigService,
  ) {}

  currentMonth(now: Date = new Date()): string {
    return dateStr(civilToday(now)).slice(0, 7);
  }

  resolveMonth(month: string | undefined, now: Date): string {
    const current = this.currentMonth(now);
    if (month === undefined) return current;
    if (!MONTH_RE.test(month)) throw validationError('month debe ser YYYY-MM');
    if (month > addMonths(current, MAX_FUTURE_MONTHS)) throw validationError(`Solo hasta ${MAX_FUTURE_MONTHS} meses adelante`);
    return month;
  }

  // ───────────── consulta ─────────────

  async month(userId: string, monthParam?: string, now: Date = new Date(), opts: { committed?: boolean } = {}): Promise<BudgetMonthResponse> {
    const month = this.resolveMonth(monthParam, now);
    const current = this.currentMonth(now);
    const [versions, overrides, aggs, committed] = await Promise.all([
      this.versions(userId),
      this.prisma.budgetMonthOverride.findMany({ where: { userId, month: parseCivilDateOnly(monthStart(month)) } }),
      this.stats.aggregates(userId, month, month),
      opts.committed === false ? Promise.resolve(emptyCommitted()) : this.committed(userId, month, now),
    ]);
    const spentBy = (aggs.get(month) ?? emptyAgg()).expenseByCat;
    const overrideBy = new Map(overrides.map((o) => [o.key, o.amount]));
    const line = (key: BudgetKey, spent: Prisma.Decimal, c: { total: Prisma.Decimal; estimated: Prisma.Decimal }): BudgetLine => {
      const base = baseLimitFor(versions, key, month);
      const ov = overrideBy.get(key) ?? null;
      return buildLine({ key, limit: ov ?? base, source: ov ? 'month' : 'base', base, spent, committed: c.total, estimated: c.estimated });
    };
    const zero = { total: DEC_ZERO, estimated: DEC_ZERO };

    // Global: TODO el gasto (incluye Sin categoría y categorías sin límite).
    let spentAll = DEC_ZERO;
    for (const v of spentBy.values()) spentAll = spentAll.plus(v);
    let cAll = { total: DEC_ZERO, estimated: DEC_ZERO };
    for (const v of committed.byKey.values()) cAll = { total: cAll.total.plus(v.total), estimated: cAll.estimated.plus(v.estimated) };
    const global = line('GLOBAL', spentAll, cAll);

    const categories: BudgetLine[] = [];
    const unlimited: BudgetUnlimitedLine[] = [];
    for (const key of [...EXPENSE_CATEGORIES, 'NONE' as const]) {
      const spent = spentBy.get(key) ?? DEC_ZERO;
      const c = committed.byKey.get(key) ?? zero;
      const l = key === 'NONE' ? null : line(key, spent, c);
      if (l && l.limit !== null) categories.push(l);
      else if (!spent.isZero() || !c.total.isZero()) unlimited.push({ key, spent: moneyText(spent), committed: moneyText(c.total) });
    }
    categories.sort((a, b) => (b.pct_used ?? 0) - (a.pct_used ?? 0) || a.key.localeCompare(b.key));
    unlimited.sort((a, b) => Number(b.spent) - Number(a.spent));

    return {
      month,
      current_month: current,
      editable: month >= current,
      has_limits: global.limit !== null || categories.length > 0,
      global,
      categories,
      unlimited,
      committed_items: committed.items,
      unestimated: committed.unestimated,
    };
  }

  private async versions(userId: string): Promise<BaseVersion[]> {
    const rows = await this.prisma.budgetLimit.findMany({ where: { userId } });
    return rows.map((r) => ({ key: r.key, fromMonth: dateStr(r.fromMonth).slice(0, 7), amount: r.amount }));
  }

  /** Comprometido de `month` desde hoy (mes pasado → nada). */
  async committed(userId: string, month: string, now: Date = new Date()): Promise<Committed> {
    const out = emptyCommitted();
    const today = civilToday(now);
    const first = parseCivilDateOnly(monthStart(month));
    const last = parseCivilDateOnly(monthEnd(month));
    if (last.getTime() < today.getTime()) return out;
    const from = first.getTime() > today.getTime() ? first : today;

    const templates = await this.prisma.recurringTemplate.findMany({
      where: { userId, archivedAt: null, kind: { in: ['debit_expense', 'credit_purchase'] } },
    });
    if (!templates.length) return out;
    const ids = templates.map((t) => t.id);
    const [occurrences, expected] = await Promise.all([
      this.prisma.recurringOccurrence.findMany({ where: { templateId: { in: ids }, dueDate: { gte: first, lte: last } } }),
      templateAmounts(this.prisma, templates), // fijo o promedio de 6 (regla única, Fase 8b-2)
    ]);
    const occBy = new Map(occurrences.map((o) => [`${o.templateId}|${dateStr(o.dueDate)}`, o]));
    const unestimated = new Set<string>();

    for (const t of templates) {
      const dates: Date[] = [];
      // Por confirmar del mes (también las ya vencidas).
      for (const o of occurrences) if (o.templateId === t.id && o.status === 'por_confirmar') dates.push(o.dueDate);
      // Fechas desde hoy aún sin ocurrencia (plantillas activas).
      if (t.status === 'active') {
        for (const d of datesBetween(ruleOf(t), from, last)) if (!occBy.has(`${t.id}|${dateStr(d)}`)) dates.push(d);
      }
      if (!dates.length) continue;
      const { amount, estimated } = expected.get(t.id) ?? { amount: null, estimated: true };
      const key = (t.category ?? 'NONE') as StatsExpenseKey;
      for (const d of dates.sort((a, b) => a.getTime() - b.getTime())) {
        out.items.push({
          template_id: t.id,
          description: t.description,
          category: (t.category as TransactionCategory | null) ?? null,
          date: dateStr(d),
          amount: amount ? moneyText(amount) : null,
          estimated,
        });
        if (!amount) {
          unestimated.add(t.id);
          continue;
        }
        const cur = out.byKey.get(key) ?? { total: DEC_ZERO, estimated: DEC_ZERO };
        out.byKey.set(key, { total: cur.total.plus(amount), estimated: estimated ? cur.estimated.plus(amount) : cur.estimated });
      }
    }
    out.items.sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description));
    out.unestimated = templates
      .filter((t) => unestimated.has(t.id))
      .map((t) => ({ template_id: t.id, description: t.description, category: (t.category as TransactionCategory | null) ?? null }));
    return out;
  }

  // ───────────── configuración ─────────────

  /** Límites base: rigen desde el mes en curso (los meses pasados conservan el suyo). */
  async updateLimits(userId: string, limits: { key: string; amount: number | null }[], now: Date = new Date()): Promise<BudgetMonthResponse> {
    const month = this.currentMonth(now);
    const fromMonth = parseCivilDateOnly(monthStart(month));
    this.validateItems(limits);
    const versions = await this.versions(userId);
    await this.prisma.$transaction(async (tx) => {
      for (const { key, amount } of limits) {
        const value = amount === null ? null : dec(amount);
        const previous = baseLimitFor(versions.filter((v) => v.fromMonth < month), key, month);
        const hasRow = versions.some((v) => v.key === key && v.fromMonth === month);
        const same = value === null ? previous === null : previous !== null && previous.equals(value);
        if (same) {
          // Vuelve al valor que ya regía: la versión de este mes sobra.
          if (hasRow) await tx.budgetLimit.deleteMany({ where: { userId, key, fromMonth } });
          continue;
        }
        await tx.budgetLimit.upsert({
          where: { userId_key_fromMonth: { userId, key, fromMonth } },
          create: { userId, key, fromMonth, amount: value },
          update: { amount: value },
        });
      }
    });
    await this.evaluateAlerts(userId, now);
    return this.month(userId, month, now);
  }

  /** Ajustes de UN mes (en curso o futuro); null = volver al base. */
  async updateMonth(userId: string, month: string, overrides: { key: string; amount: number | null }[], now: Date = new Date()): Promise<BudgetMonthResponse> {
    const m = this.resolveMonth(month, now);
    if (m < this.currentMonth(now)) throw validationError('Solo se ajustan el mes en curso o meses futuros');
    this.validateItems(overrides);
    const monthDate = parseCivilDateOnly(monthStart(m));
    await this.prisma.$transaction(async (tx) => {
      for (const { key, amount } of overrides) {
        if (amount === null) await tx.budgetMonthOverride.deleteMany({ where: { userId, key, month: monthDate } });
        else
          await tx.budgetMonthOverride.upsert({
            where: { userId_key_month: { userId, key, month: monthDate } },
            create: { userId, key, month: monthDate, amount: dec(amount) },
            update: { amount: dec(amount) },
          });
      }
    });
    if (m === this.currentMonth(now)) await this.evaluateAlerts(userId, now);
    return this.month(userId, m, now);
  }

  private validateItems(items: { key: string; amount: number | null }[]): void {
    const seen = new Set<string>();
    for (const { key } of items) {
      if (!isBudgetKey(key)) throw validationError(`Categoría sin presupuesto: ${key}`);
      if (seen.has(key)) throw validationError(`Categoría repetida: ${key}`);
      seen.add(key);
    }
  }

  // ───────────── umbrales ─────────────

  /**
   * Evalúa los umbrales del mes en curso. Por cada línea con límite: el nivel más
   * alto alcanzado se registra con ON CONFLICT DO NOTHING; si es nuevo, UNA
   * alerta. Los niveles inferiores se marcan como emitidos (sin alerta).
   * Devuelve las alertas creadas (pruebas).
   */
  async evaluateAlerts(userId: string, now: Date = new Date()): Promise<{ key: BudgetKey; level: BudgetAlertLevel }[]> {
    const b = await this.month(userId, undefined, now, { committed: false });
    const monthDate = parseCivilDateOnly(monthStart(b.month));
    const created: { key: BudgetKey; level: BudgetAlertLevel }[] = [];
    for (const l of [b.global, ...b.categories]) {
      if (l.limit === null) continue;
      const levels = levelsReached(dec(l.spent), dec(l.limit));
      if (!levels.length) continue;
      const highest = levels[levels.length - 1]!;
      const inserted = await this.prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO budget_alerts_sent (id, user_id, month, key, level)
        VALUES (gen_random_uuid()::text, ${userId}, ${monthDate}, ${l.key}, ${highest})
        ON CONFLICT (user_id, month, key, level) DO NOTHING RETURNING id`;
      for (const lower of levels.slice(0, -1)) {
        await this.prisma.$executeRaw`
          INSERT INTO budget_alerts_sent (id, user_id, month, key, level)
          VALUES (gen_random_uuid()::text, ${userId}, ${monthDate}, ${l.key}, ${lower})
          ON CONFLICT (user_id, month, key, level) DO NOTHING`;
      }
      if (!inserted.length) continue;
      await this.notifications.send({
        userId,
        type: 'budget_threshold',
        title: LEVEL_TITLE[highest](keyName(l.key), Math.floor(l.pct_used ?? 0)).slice(0, 100),
        message: `Llevas ${this.fmt(l.spent)} de ${this.fmt(l.limit)} en ${monthLabel(b.month)}${
          highest === 'over' ? ` (rebasado por ${this.fmt(moneyText(dec(l.spent).minus(dec(l.limit))))})` : ''
        }. Es un aviso: no bloquea tus registros.`,
        referenceId: l.key,
        referenceType: 'budget',
      });
      created.push({ key: l.key, level: highest });
    }
    return created;
  }

  /** Nunca lanza: lo usan el interceptor (tras un gasto) y el job diario. */
  async evaluateSafe(userId: string, now: Date = new Date()): Promise<void> {
    try {
      await this.evaluateAlerts(userId, now);
    } catch (e) {
      this.logger.warn(`[Presupuesto] no se pudieron evaluar los umbrales: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Job 00:10: todos los usuarios con algún límite. */
  async evaluateAll(now: Date = new Date()): Promise<number> {
    const users = await this.prisma.budgetLimit.findMany({ distinct: ['userId'], select: { userId: true } });
    const overrides = await this.prisma.budgetMonthOverride.findMany({ distinct: ['userId'], select: { userId: true } });
    const ids = [...new Set([...users, ...overrides].map((u) => u.userId))];
    for (const id of ids) await this.evaluateSafe(id, now);
    return ids.length;
  }

  private fmt(amount: string): string {
    const cfg = this.config.get();
    try {
      return new Intl.NumberFormat(cfg.locale, { style: 'currency', currency: cfg.currency }).format(Number(amount));
    } catch {
      return `$${amount}`;
    }
  }
}

function emptyCommitted(): Committed {
  return { byKey: new Map(), items: [], unestimated: [] };
}

export function monthLabel(month: string): string {
  const name = new Intl.DateTimeFormat('es-MX', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  return `${name} ${month.slice(0, 4)}`;
}

export { BUDGET_KEYS };
