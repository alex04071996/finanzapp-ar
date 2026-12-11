import { Injectable } from '@nestjs/common';
import type {
  StatsDataGap,
  StatsExpenseKey,
  StatsIncomeKey,
  StatsMonthResponse,
  StatsTrendResponse,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { civilToday } from '../common/timezone';
import { validationError } from '../common/rejection';
import { gapsTouching } from './known-gaps';
import { cashbackSql, extraByJobSql, firstMonthSql, monthlyAggregateSql, unregisteredExpenseSql } from './stats-sql';
import { EXTRA_INCOME_CATEGORIES } from '../common/category-labels';
import {
  D,
  addMonths,
  average,
  avgMonths,
  categoryRows,
  emptyAgg,
  expenseOf,
  extraBreakdown,
  extraOf,
  type ExtraJobRow,
  incomeOf,
  incomeRows,
  money,
  monthEnd,
  monthRange,
  monthStart,
  pct,
  reference,
  share,
  topCategories,
  ZERO,
  type MonthAgg,
} from './stats-compute';

interface AggRow {
  month: string;
  kind: 'expense' | 'income';
  source: 'credit' | 'debit';
  category: string | null;
  amount: string;
}

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-2 — estadísticas de gasto e ingreso. Las definiciones viven en
// stats-sql.ts; aquí solo se agregan por mes y se arman las respuestas.
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  currentMonth(): string {
    const t = civilToday(new Date());
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  // Mes pedido (por omisión el en curso); futuro → 400.
  resolveMonth(month: string | undefined, field = 'month'): string {
    const current = this.currentMonth();
    const m = month ?? current;
    if (m > current) throw validationError(`${field} no puede ser un mes futuro`);
    return m;
  }

  async firstMonth(userId: string): Promise<string | null> {
    const [r] = await this.prisma.$queryRaw<{ month: string | null }[]>(firstMonthSql(userId));
    return r?.month ?? null;
  }

  // Agregados de [from, to] (meses inclusive), uno por mes (vacío si no hubo nada).
  // Fase 10a-1: `excludeTermInterest` (proyección) quita los rendimientos de inversiones a plazo.
  async aggregates(userId: string, from: string, to: string, opts: { excludeTermInterest?: boolean } = {}): Promise<Map<string, MonthAgg>> {
    const a = monthStart(from);
    const b = monthEnd(to);
    const [rows, cashback, unregistered] = await Promise.all([
      this.prisma.$queryRaw<AggRow[]>(monthlyAggregateSql(userId, a, b, opts.excludeTermInterest)),
      this.prisma.$queryRaw<{ month: string; amount: string }[]>(cashbackSql(userId, a, b)),
      this.prisma.$queryRaw<{ month: string; amount: string }[]>(unregisteredExpenseSql(userId, a, b)),
    ]);
    const out = new Map<string, MonthAgg>(monthRange(from, to).map((m) => [m, emptyAgg()]));
    const get = (m: string) => {
      let agg = out.get(m);
      if (!agg) out.set(m, (agg = emptyAgg()));
      return agg;
    };
    for (const r of rows) {
      const agg = get(r.month);
      const amount = D(r.amount);
      if (r.kind === 'expense') {
        const key = (r.category ?? 'NONE') as StatsExpenseKey;
        agg.expenseByCat.set(key, (agg.expenseByCat.get(key) ?? ZERO).plus(amount));
        if (r.source === 'credit') agg.credit = agg.credit.plus(amount);
        else agg.debit = agg.debit.plus(amount);
      } else {
        const key = (r.category ?? 'NONE') as StatsIncomeKey;
        agg.incomeByCat.set(key, (agg.incomeByCat.get(key) ?? ZERO).plus(amount));
      }
    }
    for (const r of cashback) get(r.month).cashback = D(r.amount);
    for (const r of unregistered) get(r.month).unregistered = D(r.amount);
    return out;
  }

  async month(userId: string, monthParam?: string): Promise<StatsMonthResponse> {
    const month = this.resolveMonth(monthParam);
    const current = this.currentMonth();
    const [first, aggs, extraJobs] = await Promise.all([
      this.firstMonth(userId),
      this.aggregates(userId, addMonths(month, -3), month),
      this.prisma.$queryRaw<ExtraJobRow[]>(extraByJobSql(userId, monthStart(month), monthEnd(month), EXTRA_INCOME_CATEGORIES)), // Fase 11-2
    ]);
    const cur = aggs.get(month) ?? emptyAgg();
    const expense = expenseOf(cur);
    const income = incomeOf(cur);
    const savings = income.minus(expense);

    const prevMonth = addMonths(month, -1);
    const prevExpense = first && prevMonth >= first ? expenseOf(aggs.get(prevMonth) ?? emptyAgg()) : null;
    const avg = avgMonths(month, first);
    const avgExpense = average(avg, (m) => expenseOf(aggs.get(m) ?? emptyAgg()));
    const uncategorized = cur.expenseByCat.get('NONE') ?? ZERO;

    return {
      month,
      current_month: current,
      is_partial: month === current,
      first_month: first,
      totals: {
        expense: money(expense),
        income: money(income),
        savings: money(savings),
        savings_rate: pct(savings, income),
        credit_expense: money(cur.credit),
        debit_expense: money(cur.debit),
        cashback: money(cur.cashback),
      },
      expense_prev: reference(expense, prevExpense),
      expense_avg3: { ...reference(expense, avgExpense), months: avg.length },
      categories: categoryRows(month, aggs, first),
      income_categories: incomeRows(cur),
      extra: { amount: money(extraOf(cur)), share: share(extraOf(cur), income), ...extraBreakdown(extraOf(cur), extraJobs) }, // Fase 11-1 / 11-2
      quality: {
        uncategorized_amount: money(uncategorized),
        uncategorized_share: share(uncategorized, expense),
        gaps: gapsTouching(await this.knownGaps(userId), month, month),
        unregistered_expense: money(cur.unregistered),
      },
    };
  }

  // Fase 13-1: huecos conocidos del usuario (dato de la instancia en stats_known_gaps).
  private async knownGaps(userId: string): Promise<StatsDataGap[]> {
    const rows = await this.prisma.statsKnownGap.findMany({ where: { userId }, orderBy: { fromMonth: 'asc' } });
    return rows.map((g) => ({ from: g.fromMonth, to: g.toMonth, message: g.message }));
  }

  async trend(userId: string, toParam?: string, monthsParam?: number): Promise<StatsTrendResponse> {
    const to = this.resolveMonth(toParam, 'to');
    const n = monthsParam ?? 12;
    const from = addMonths(to, -(n - 1));
    const current = this.currentMonth();
    const aggs = await this.aggregates(userId, from, to);
    const months = monthRange(from, to);
    const top = topCategories(months, aggs);
    const gaps = gapsTouching(await this.knownGaps(userId), from, to);

    const points = months.map((m) => {
      const a = aggs.get(m) ?? emptyAgg();
      const expense = expenseOf(a);
      const income = incomeOf(a);
      return {
        month: m,
        is_partial: m === current,
        expense: money(expense),
        income: money(income),
        savings: money(income.minus(expense)),
        credit_expense: money(a.credit),
        debit_expense: money(a.debit),
        cashback: money(a.cashback),
        uncategorized_share: share(a.expenseByCat.get('NONE') ?? ZERO, expense),
        has_gap: gaps.some((g) => g.from <= m && g.to >= m),
        extra_income: money(extraOf(a)), // Fase 11-1
      };
    });
    const series: StatsTrendResponse['by_category'] = top.map((k) => ({
      key: k,
      values: months.map((m) => money(aggs.get(m)?.expenseByCat.get(k) ?? ZERO)),
    }));
    const other = months.map((m) => {
      const a = aggs.get(m) ?? emptyAgg();
      const inTop = top.reduce((s, k) => s.plus(a.expenseByCat.get(k) ?? ZERO), ZERO);
      return expenseOf(a).minus(inTop);
    });
    if (other.some((v) => !v.isZero())) series.push({ key: 'OTHER', values: other.map(money) });
    return { from, to, points, top_categories: top, by_category: series, gaps };
  }
}
