import { Prisma } from '@prisma/client';
import type {
  Plan,
  ProjectionGeneralMonth,
  ProjectionMonth,
  ProjectionPlanPriority,
  ProjectionSimulationCredit,
  ProjectionSimulationOption,
  StatsIncomeKey,
} from '@finanzapp/contracts';
import { addMonths } from '../stats/stats-compute';
import { INSTALLMENT_OPTIONS } from '../plans/plans-compute';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — cálculo PURO de la proyección (probado en projection-compute.spec):
// filas del mes, saldo acumulado contra el colchón, vista general, reparto del
// libre por prioridad de metas y el simulador "¿y si…?" (no persiste nada).
// ─────────────────────────────────────────────────────────────────────────

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

export interface MonthInputs {
  month: string;
  incomeByCat: Map<StatsIncomeKey, Prisma.Decimal>; // promedio (sin RENDIMIENTOS)
  yields: Prisma.Decimal;
  variable: Prisma.Decimal;
  fixed: Prisma.Decimal;
  fixedEstimated: Prisma.Decimal;
  installments: Prisma.Decimal;
  contributions: Prisma.Decimal;
  // Fase 10a-1: vencimientos de inversiones a plazo (neto estimado → libre; capital → solo saldo).
  maturitiesInterest?: Prisma.Decimal;
  maturitiesCapital?: Prisma.Decimal;
  // Fase 10a-2: rentas esperadas de los contratos vigentes (plantillas); sus cobros pasados no entran al promedio.
  rents?: Prisma.Decimal;
  // Fase 11-1: pendiente de los cobros esperados de trabajos que vencen en el mes, por fuente (sus cobros
  // pasados no entran al promedio).
  jobCollections?: Map<StatsIncomeKey, Prisma.Decimal>;
}

/** Una fila mes a mes; `balance` lo pone `accumulate` con `_delta` (libre después de aportaciones + capital que regresa). */
export function monthRow(i: MonthInputs): Omit<ProjectionMonth, 'balance' | 'below_cushion'> & { _delta: Prisma.Decimal } {
  const rents = i.rents ?? ZERO;
  const byCat = new Map(i.incomeByCat);
  if (rents.gt(0)) byCat.set('RENTAS', (byCat.get('RENTAS') ?? ZERO).plus(rents));
  let jobs = ZERO;
  for (const [k, v] of i.jobCollections ?? []) {
    byCat.set(k, (byCat.get(k) ?? ZERO).plus(v));
    jobs = jobs.plus(v);
  }
  let income = ZERO;
  for (const v of byCat.values()) income = income.plus(v);
  const matInterest = i.maturitiesInterest ?? ZERO;
  const matCapital = i.maturitiesCapital ?? ZERO;
  const free = income.plus(i.yields).plus(matInterest).minus(i.variable).minus(i.fixed).minus(i.installments);
  const freeAfter = free.minus(i.contributions);
  return {
    month: i.month,
    income: money(income),
    income_by_category: [...byCat.entries()]
      .filter(([, v]) => !v.isZero())
      .sort((a, b) => b[1].comparedTo(a[1]))
      .map(([key, v]) => ({ key, amount: money(v) })),
    yields: money(i.yields),
    variable_expense: money(i.variable),
    fixed: money(i.fixed),
    fixed_estimated: money(i.fixedEstimated),
    installments: money(i.installments),
    maturities_interest: money(matInterest),
    maturities_capital: money(matCapital),
    rents: money(rents),
    job_collections: money(jobs),
    free: money(free),
    contributions: money(i.contributions),
    free_after: money(freeAfter),
    _delta: freeAfter.plus(matCapital),
  };
}

/** Saldo acumulado desde el inicial; bajo colchón si queda < colchón (con colchón > 0). */
export function accumulate(start: Prisma.Decimal, deltas: Prisma.Decimal[], cushion: Prisma.Decimal): { balances: Prisma.Decimal[]; below: boolean[] } {
  let b = start;
  const balances: Prisma.Decimal[] = [];
  const below: boolean[] = [];
  for (const d of deltas) {
    b = b.plus(d);
    balances.push(b);
    below.push(cushion.gt(0) ? b.lt(cushion) : b.lt(0));
  }
  return { balances, below };
}

export function generalMonths(
  months: string[],
  incomeAvg: Prisma.Decimal,
  expenseAvg: Prisma.Decimal,
  start: Prisma.Decimal,
  cushion: Prisma.Decimal,
): ProjectionGeneralMonth[] {
  const free = incomeAvg.minus(expenseAvg);
  const { balances, below } = accumulate(start, months.map(() => free), cushion);
  return months.map((m, k) => ({
    month: m,
    income: money(incomeAvg),
    expense: money(expenseAvg),
    free: money(free),
    balance: money(balances[k]!),
    below_cushion: below[k]!,
  }));
}

/**
 * Reparto del libre mensual por prioridad: primero las metas con fecha (su
 * aportación sugerida si alcanza; si no, lo que queda), luego las sin fecha con
 * lo sobrante. Fecha estimada = faltante ÷ asignado, desde el primer mes.
 */
export function prioritize(plans: Plan[], freeMonthly: Prisma.Decimal, startMonth: string): ProjectionPlanPriority[] {
  let pool = Prisma.Decimal.max(ZERO, freeMonthly);
  const active = plans.filter((p) => p.status === 'active').sort((a, b) => a.priority - b.priority);
  const out = new Map<string, ProjectionPlanPriority>();
  const eta = (remaining: Prisma.Decimal, alloc: Prisma.Decimal) =>
    alloc.gt(0) ? addMonths(startMonth, remaining.div(alloc).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber() - 1) : null;
  const base = (p: Plan) => ({ plan_id: p.id, name: p.name, priority: p.priority, target_date: p.target_date });
  for (const p of active) {
    const remaining = D(p.remaining);
    if (remaining.isZero()) {
      out.set(p.id, { ...base(p), needed_monthly: null, allocated_monthly: '0.00', status: 'reached', estimated_month: null });
      continue;
    }
    if (p.suggestion.monthly === null) continue; // sin fecha: segunda pasada
    const need = D(p.suggestion.monthly);
    const alloc = Prisma.Decimal.min(need, pool);
    pool = pool.minus(alloc);
    out.set(p.id, {
      ...base(p),
      needed_monthly: money(need),
      allocated_monthly: money(alloc),
      status: alloc.gte(need) ? 'covered' : alloc.gt(0) ? 'partial' : 'uncovered',
      estimated_month: eta(remaining, alloc),
    });
  }
  for (const p of active) {
    if (out.has(p.id)) continue;
    const alloc = pool;
    pool = ZERO;
    out.set(p.id, { ...base(p), needed_monthly: null, allocated_monthly: money(alloc), status: 'no_date', estimated_month: eta(D(p.remaining), alloc) });
  }
  return active.map((p) => out.get(p.id)!);
}

/**
 * "¿Y si…?": aplica una compra a la serie de "libre después de aportaciones":
 * contado (todo en el mes elegido) y 3–24 meses sin intereses (cuota ÷N HALF_UP
 * desde el mes elegido). `release` (lo apartado de la meta) vuelve al saldo ese
 * mes. Solo cálculo: no persiste nada.
 */
export function simulate(input: {
  months: string[];
  freeAfter: Prisma.Decimal[];
  start: Prisma.Decimal;
  cushion: Prisma.Decimal;
  amount: Prisma.Decimal;
  month: string;
  release: Prisma.Decimal;
}): { base: Prisma.Decimal[]; options: ProjectionSimulationOption[] } {
  const base = accumulate(input.start, input.freeAfter, input.cushion).balances;
  const at = input.months.indexOf(input.month);
  const options = ([1, ...INSTALLMENT_OPTIONS] as const).map((n) => {
    const monthly = n === 1 ? input.amount : input.amount.div(n).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const deltas = input.freeAfter.map((f, k) => {
      let d = f;
      if (k === at) d = d.plus(input.release);
      if (at >= 0 && k >= at && k < at + n) d = d.minus(monthly);
      return d;
    });
    const { balances, below } = accumulate(input.start, deltas, input.cushion);
    let min = 0;
    balances.forEach((b, k) => (b.lt(balances[min]!) ? (min = k) : null));
    return {
      installments: n,
      monthly: money(monthly),
      balances: balances.map(money),
      min_balance: money(balances[min] ?? input.start),
      min_month: input.months[min] ?? input.month,
      below_cushion_months: input.months.filter((_, k) => below[k]),
      beyond_horizon: at < 0 ? n : Math.max(0, at + n - input.months.length),
    };
  });
  return { base, options };
}

/**
 * Fase 9-2 — la compra a CRÉDITO en el "¿y si…?": el enganche sale en el mes de
 * compra y cada cuota de la tabla en el mes de su fecha (quincenal: dos por mes).
 * `release` (lo apartado de la meta) vuelve al saldo el mes de compra.
 */
export function simulateCreditSeries(input: {
  months: string[];
  freeAfter: Prisma.Decimal[];
  start: Prisma.Decimal;
  cushion: Prisma.Decimal;
  month: string;
  release: Prisma.Decimal;
  down: Prisma.Decimal;
  payments: { month: string; amount: Prisma.Decimal }[];
}): Pick<ProjectionSimulationCredit, 'outflows' | 'balances' | 'min_balance' | 'min_month' | 'below_cushion_months' | 'beyond_horizon'> {
  const at = input.months.indexOf(input.month);
  const outflows = input.months.map((m, k) =>
    input.payments.filter((p) => p.month === m).reduce((a, p) => a.plus(p.amount), k === at ? input.down : ZERO),
  );
  const deltas = input.freeAfter.map((f, k) => f.minus(outflows[k]!).plus(k === at ? input.release : ZERO));
  const { balances, below } = accumulate(input.start, deltas, input.cushion);
  let min = 0;
  balances.forEach((b, k) => (b.lt(balances[min]!) ? (min = k) : null));
  const last = input.months[input.months.length - 1] ?? input.month;
  return {
    outflows: outflows.map(money),
    balances: balances.map(money),
    min_balance: money(balances[min] ?? input.start),
    min_month: input.months[min] ?? input.month,
    below_cushion_months: input.months.filter((_, k) => below[k]),
    beyond_horizon: input.payments.filter((p) => p.month > last).length,
  };
}

export { money as moneyText, D as dec, ZERO as DEC_ZERO };
