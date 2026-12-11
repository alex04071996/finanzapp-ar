import { maturitiesByMonth } from '../investments/term-ledger';
import { expectedCollectionsByMonth } from '../jobs/job-ledger';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ProjectionFixedItem,
  ProjectionHorizon,
  ProjectionMonth,
  ProjectionResponse,
  ProjectionSimulationResponse,
  StatsIncomeKey,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { StatsService } from '../stats/stats.service';
import { PlansService } from '../plans/plans.service';
import { addMonths, avgMonths, emptyAgg, expenseOf, monthEnd, monthStart } from '../stats/stats-compute';
import { variableExpenseSql } from '../stats/stats-sql';
import { templateAmounts, templateDatesIn, type ExpectedAmount } from '../recurring/template-amounts';
import { installmentSchedule } from '../credit/installments/installment-schedule';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { notFound, validationError } from '../common/rejection';
import { DEC_ZERO, accumulate, dec, generalMonths, monthRow, moneyText, prioritize, simulate, simulateCreditSeries, type MonthInputs } from './projection-compute';
import { defaultFirstPayment, simulateCredit } from '../loans/credit-simulation';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — proyección de flujo (definiciones: contracts/projection.d.ts y
// ARCHITECTURE §4). Reutiliza: los agregados de Estadísticas (ingresos y gasto
// total), su SQL con las marcas recurrente/a meses (gasto variable), el monto
// esperado de plantillas (recurring/template-amounts), el calendario de cuotas
// (credit/installments) y las metas (disponible sin comprometer y sugeridas).
// ─────────────────────────────────────────────────────────────────────────

export const HORIZONS: ProjectionHorizon[] = [3, 6, 12];
const EXPENSE_KINDS = ['debit_expense', 'credit_purchase'] as const;
// Fase 9-1: los pagos de préstamo entran como fijos con el monto de CADA fila de su
// tabla (capital + interés + IVA) hasta su último pago real.

interface Context {
  current: string;
  months: string[];
  rows: (ProjectionMonth & { _delta: Prisma.Decimal })[];
  currentRow: ProjectionMonth;
  start: Prisma.Decimal;
  cushion: Prisma.Decimal;
}

@Injectable()
export class ProjectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: StatsService,
    private readonly plans: PlansService,
  ) {}

  parseHorizon(v: unknown): ProjectionHorizon {
    if (v === undefined || v === null || v === '') return 3;
    const n = Number(v);
    if (!HORIZONS.includes(n as ProjectionHorizon)) throw validationError('horizon debe ser 3, 6 o 12');
    return n as ProjectionHorizon;
  }

  async projection(userId: string, horizon: ProjectionHorizon = 3, now: Date = new Date()): Promise<ProjectionResponse> {
    const today = civilToday(now);
    const current = dateStr(today).slice(0, 7);
    const months = Array.from({ length: horizon }, (_, k) => addMonths(current, k + 1));

    // ── Bases: promedios de los meses completos previos (hasta 3) ──
    const first = await this.stats.firstMonth(userId);
    const basisMonths = avgMonths(current, first);
    const n = basisMonths.length;
    // Fase 10a-1: sin los rendimientos de inversiones a plazo (se proyecta cada vencimiento aparte).
    const aggs = n ? await this.stats.aggregates(userId, basisMonths[0]!, basisMonths[n - 1]!, { excludeTermInterest: true }) : new Map();
    const avg = (f: (m: string) => Prisma.Decimal) =>
      n ? basisMonths.reduce((a, m) => a.plus(f(m)), DEC_ZERO).div(n).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : DEC_ZERO;
    const agg = (m: string) => aggs.get(m) ?? emptyAgg();
    const incomeKeys = new Set<StatsIncomeKey>();
    for (const m of basisMonths) for (const k of agg(m).incomeByCat.keys()) if (k !== 'RENDIMIENTOS') incomeKeys.add(k);
    const incomeByCat = new Map<StatsIncomeKey, Prisma.Decimal>(
      [...incomeKeys].map((k) => [k, avg((m) => agg(m).incomeByCat.get(k) ?? DEC_ZERO)]),
    );
    const yields = avg((m) => agg(m).incomeByCat.get('RENDIMIENTOS') ?? DEC_ZERO);
    const expenseAvg = avg((m) => expenseOf(agg(m)));
    const variableRows = n
      ? await this.prisma.$queryRaw<{ month: string; amount: string }[]>(variableExpenseSql(userId, monthStart(basisMonths[0]!), monthEnd(basisMonths[n - 1]!)))
      : [];
    const variableBy = new Map(variableRows.map((r) => [r.month, dec(r.amount)]));
    const variable = avg((m) => variableBy.get(m) ?? DEC_ZERO);
    let incomeAvg = DEC_ZERO;
    for (const v of incomeByCat.values()) incomeAvg = incomeAvg.plus(v);

    // ── Plantillas activas (fijos y aportaciones) y cuotas ──
    const templates = await this.prisma.recurringTemplate.findMany({
      where: { userId, archivedAt: null, status: 'active', kind: { in: [...EXPENSE_KINDS, 'plan_contribution', 'loan_payment'] } },
      orderBy: { description: 'asc' },
    });
    const expected = await templateAmounts(this.prisma, templates);
    const loanIds = templates.filter((t) => t.kind === 'loan_payment' && t.loanId).map((t) => t.loanId!);
    const loanRows = loanIds.length
      ? await this.prisma.loanScheduleRow.findMany({ where: { loanId: { in: loanIds } }, select: { loanId: true, dueDate: true, payment: true, paid: true } })
      : [];
    const [installmentPlans, openCycles, user, summary] = await Promise.all([
      this.prisma.creditTransaction.findMany({
        where: { userId, isInstallment: true, installmentsRemaining: { gt: 0 } },
        include: { card: { select: { name: true } } },
      }),
      this.prisma.creditCycle.findMany({ where: { card: { userId }, status: 'open' }, select: { cardId: true, paymentDue: true } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { projectionCushion: true } }),
      this.plans.summary(userId),
    ]);
    const schedule = installmentSchedule(
      installmentPlans
        .filter((p) => p.installmentAmount !== null)
        .map((p) => ({ id: p.id, description: p.description, cardId: p.cardId, cardName: p.card.name, installmentAmount: p.installmentAmount!, installmentsRemaining: p.installmentsRemaining ?? 0 })),
      new Map(openCycles.map((c) => [c.cardId, dateStr(c.paymentDue).slice(0, 7)])),
      current,
    );

    const maturities = await maturitiesByMonth(this.prisma, userId, today); // Fase 10a-1
    // Fase 10a-2: rentas de los contratos vigentes = plantillas de depósito ligadas a un contrato.
    const rentTemplates = await this.prisma.recurringTemplate.findMany({
      where: { userId, archivedAt: null, status: 'active', kind: 'debit_deposit', rentalContractId: { not: null }, amount: { not: null } },
    });
    // Fase 11-1: cobros esperados de trabajos (pendiente por mes; los vencidos no se proyectan).
    const jobCollections = await expectedCollectionsByMonth(this.prisma, userId, today);
    const inputsFor = (m: string): MonthInputs => {
      const from = parseCivilDateOnly(monthStart(m));
      const to = parseCivilDateOnly(monthEnd(m));
      let fixed = DEC_ZERO;
      let fixedEstimated = DEC_ZERO;
      let contributions = DEC_ZERO;
      for (const t of templates) {
        if (t.kind === 'loan_payment') {
          // El mes en curso cuenta su pago aunque ya esté pagado (estimación del mes completo).
          for (const r of loanRows) {
            if (r.loanId !== t.loanId || r.dueDate < from || r.dueDate > to || (r.paid && m !== current)) continue;
            fixed = fixed.plus(r.payment);
          }
          continue;
        }
        const e: ExpectedAmount = expected.get(t.id) ?? { amount: null, estimated: true };
        if (!e.amount) continue;
        const total = e.amount.times(templateDatesIn(t, from, to).length);
        if (total.isZero()) continue;
        if (t.kind === 'plan_contribution') contributions = contributions.plus(total);
        else {
          fixed = fixed.plus(total);
          if (e.estimated) fixedEstimated = fixedEstimated.plus(total);
        }
      }
      const mat = maturities.get(m);
      let rents = DEC_ZERO;
      for (const t of rentTemplates) rents = rents.plus(t.amount!.times(templateDatesIn(t, from, to).length));
      return { month: m, incomeByCat, yields, variable, fixed, fixedEstimated, installments: schedule.byMonth.get(m) ?? DEC_ZERO, contributions, maturitiesInterest: mat?.interest, maturitiesCapital: mat?.capital, rents, jobCollections: jobCollections.get(m) };
    };

    const start = dec(summary.available_uncommitted);
    const cushion = user.projectionCushion;
    const raw = months.map((m) => monthRow(inputsFor(m)));
    const { balances, below } = accumulate(start, raw.map((r) => r._delta), cushion);
    const rows = raw.map((r, k) => ({ ...r, balance: moneyText(balances[k]!), below_cushion: below[k]! }));
    const cur = monthRow(inputsFor(current));
    const { _delta: _cf, ...currentRow } = cur;

    const freeMonthly = months.length ? rows.reduce((a, r) => a.plus(dec(r.free)), DEC_ZERO).div(months.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : DEC_ZERO;
    const planList = await this.plans.list(userId, now);
    const fixedItems: ProjectionFixedItem[] = templates.map((t) => {
      const e = expected.get(t.id)!;
      return { template_id: t.id, description: t.description, kind: t.kind === 'plan_contribution' ? 'contribution' : 'expense', amount: e.amount ? moneyText(e.amount) : null, estimated: e.estimated };
    });

    return {
      horizon,
      current_month: current,
      available: n > 0,
      basis: {
        months: basisMonths,
        complete: n === 3,
        income_avg: moneyText(incomeAvg),
        yields_avg: moneyText(yields),
        expense_avg: moneyText(expenseAvg),
        variable_avg: moneyText(variable),
      },
      cushion: moneyText(cushion),
      starting_balance: moneyText(start),
      current: { ...currentRow, balance: moneyText(start), below_cushion: false },
      months: n ? rows.map(({ _delta, ...r }) => r) : [],
      // Fase 10a-2: la vista general suma la renta del primer mes proyectado (sin vencimientos, como antes).
      general: n ? generalMonths(months, incomeAvg.plus(yields).plus(raw[0] ? dec(raw[0].rents ?? '0') : DEC_ZERO), expenseAvg, start, cushion) : [],
      below_cushion_months: n ? rows.filter((r) => r.below_cushion).map((r) => r.month) : [],
      priority: { free_monthly: moneyText(freeMonthly), plans: n ? prioritize(planList.items, freeMonthly, months[0]!) : [] },
      fixed_items: fixedItems,
      installment_items: schedule.items,
    };
  }

  async updateSettings(userId: string, cushion: number, now: Date = new Date()): Promise<ProjectionResponse> {
    if (!(cushion >= 0)) throw validationError('El colchón no puede ser negativo');
    await this.prisma.user.update({ where: { id: userId }, data: { projectionCushion: dec(cushion) } });
    return this.projection(userId, 3, now);
  }

  /** "¿Y si…?" — solo lectura: no escribe nada. */
  async simulate(
    userId: string,
    q: {
      amount?: number;
      month: string;
      horizon: ProjectionHorizon;
      planId?: string;
      // Fase 9-2: compra a crédito (enganche en el mes de compra; primer pago el 15 del mes siguiente).
      credit?: { down: number; rate: number; term: number; frequency: 'monthly' | 'semimonthly'; vat: boolean };
    },
    now: Date = new Date(),
  ): Promise<ProjectionSimulationResponse> {
    const p = await this.projection(userId, q.horizon, now);
    if (!p.available) throw validationError('Sin meses completos con datos: no hay proyección que simular');
    const months = p.months.map((m) => m.month);
    if (!months.includes(q.month)) throw validationError(`month debe estar entre ${months[0]} y ${months[months.length - 1]}`);
    let plan: ProjectionSimulationResponse['plan'] = null;
    let amount = q.amount !== undefined ? dec(q.amount) : null;
    if (q.planId) {
      const detail = await this.plans.detail(userId, q.planId, now).catch(() => null);
      if (!detail) throw notFound('Meta no encontrada');
      plan = { id: detail.id, name: detail.name, released: detail.status === 'active' ? detail.saved : '0.00' };
      amount ??= dec(detail.target_amount);
    }
    if (!amount || amount.lte(0)) throw validationError('Indica un monto mayor a 0');
    const cushion = dec(p.cushion);
    const r = simulate({
      months,
      freeAfter: p.months.map((m) => dec(m.free_after)),
      start: dec(p.starting_balance),
      cushion,
      amount,
      month: q.month,
      release: plan ? dec(plan.released) : DEC_ZERO,
    });
    let credit: ProjectionSimulationResponse['credit'] = null;
    if (q.credit) {
      let sim: ReturnType<typeof simulateCredit>;
      try {
        sim = simulateCredit({
          price: amount, down: dec(q.credit.down), annualRate: q.credit.rate, n: q.credit.term,
          frequency: q.credit.frequency, vat: q.credit.vat, firstDate: defaultFirstPayment(q.month),
        });
      } catch (e) {
        throw validationError(e instanceof Error ? e.message : 'Crédito inválido');
      }
      const series = simulateCreditSeries({
        months,
        freeAfter: p.months.map((m) => dec(m.free_after)),
        start: dec(p.starting_balance),
        cushion,
        month: q.month,
        release: plan ? dec(plan.released) : DEC_ZERO,
        down: dec(q.credit.down),
        payments: sim.rows.map((x) => ({ month: x.dueDate.toISOString().slice(0, 7), amount: x.payment })),
      });
      const s = sim.result;
      credit = {
        down_payment: s.down_payment, financed: s.financed, payment: s.payment, payments: s.payments,
        total_paid: s.total_paid, total_interest: s.total_interest, total_vat: s.total_vat, ...series,
      };
    }
    return {
      amount: moneyText(amount),
      month: q.month,
      plan,
      months,
      base_balances: r.base.map(moneyText),
      cushion: p.cushion,
      options: r.options,
      credit,
    };
  }
}
