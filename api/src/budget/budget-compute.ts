import { Prisma } from '@prisma/client';
import type { BudgetAlertLevel, BudgetKey, BudgetLine, BudgetStatus, TransactionCategory } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — cálculo PURO del presupuesto (sin BD), probado en
// budget-compute.spec.ts: límite que rige un mes, línea de avance, estado y
// umbrales alcanzados. Los umbrales se evalúan sobre el GASTADO real (el
// comprometido es proyección: decisión 1 de la fase).
// ─────────────────────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES: TransactionCategory[] = [
  'SUPERMERCADO', 'RESTAURANTES_CAFES', 'TRANSPORTE', 'SALUD_FARMACIA', 'ENTRETENIMIENTO', 'SUSCRIPCIONES',
  'HOGAR_SERVICIOS', 'ROPA_CALZADO', 'TECNOLOGIA', 'VIAJES', 'EDUCACION', 'DEPORTES_BIENESTAR', 'INVERSION_AHORRO',
  'TRANSFERENCIA', 'COMISIONES_INTERESES', 'OTROS',
];
export const BUDGET_KEYS: BudgetKey[] = ['GLOBAL', ...EXPENSE_CATEGORIES];
export const isBudgetKey = (k: unknown): k is BudgetKey => typeof k === 'string' && (BUDGET_KEYS as string[]).includes(k);

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

export const NEAR_PCT = 80;
export const LEVELS: BudgetAlertLevel[] = ['p80', 'p100', 'over'];

/** Versión del límite base: rige desde `fromMonth` ('YYYY-MM'); amount null = sin límite desde ahí. */
export interface BaseVersion {
  key: string;
  fromMonth: string;
  amount: Prisma.Decimal | null;
}

/** Límite base que rige `month`: la versión más reciente con fromMonth ≤ month. */
export function baseLimitFor(versions: BaseVersion[], key: string, month: string): Prisma.Decimal | null {
  let best: BaseVersion | null = null;
  for (const v of versions) {
    if (v.key !== key || v.fromMonth > month) continue;
    if (!best || v.fromMonth > best.fromMonth) best = v;
  }
  return best?.amount ?? null;
}

/** % con 1 decimal; sin límite → null. */
export function pctOf(part: Prisma.Decimal, limit: Prisma.Decimal | null): number | null {
  if (!limit || limit.lte(0)) return null;
  return part.div(limit).times(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

export function statusOf(spent: Prisma.Decimal, limit: Prisma.Decimal | null): BudgetStatus {
  if (!limit) return 'none';
  if (spent.gt(limit)) return 'over';
  if (spent.gte(limit)) return 'reached';
  if (spent.gte(limit.times(NEAR_PCT).div(100))) return 'near';
  return 'ok';
}

/** Umbrales alcanzados por el gastado, de menor a mayor. */
export function levelsReached(spent: Prisma.Decimal, limit: Prisma.Decimal | null): BudgetAlertLevel[] {
  if (!limit) return [];
  const out: BudgetAlertLevel[] = [];
  if (spent.gte(limit.times(NEAR_PCT).div(100))) out.push('p80');
  if (spent.gte(limit)) out.push('p100');
  if (spent.gt(limit)) out.push('over');
  return out;
}

export function buildLine(input: {
  key: BudgetKey;
  limit: Prisma.Decimal | null;
  source: 'base' | 'month' | null;
  base: Prisma.Decimal | null;
  spent: Prisma.Decimal;
  committed: Prisma.Decimal;
  estimated: Prisma.Decimal;
}): BudgetLine {
  const { limit, spent, committed } = input;
  return {
    key: input.key,
    limit: limit ? money(limit) : null,
    limit_source: limit ? input.source : null,
    base_limit: input.base ? money(input.base) : null,
    spent: money(spent),
    committed: money(committed),
    committed_estimated: money(input.estimated),
    available: limit ? money(limit.minus(spent)) : null,
    pct_used: pctOf(spent, limit),
    pct_with_committed: pctOf(spent.plus(committed), limit),
    status: statusOf(spent, limit),
  };
}

/** Promedio de los últimos 6 montos (el primero es el más reciente), redondeado; vacío → null. */
export function lastSixAverage(amountsNewestFirst: Prisma.Decimal[]): Prisma.Decimal | null {
  const last6 = amountsNewestFirst.slice(0, 6);
  if (!last6.length) return null;
  return last6.reduce((a, b) => a.plus(b), ZERO).div(last6.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export { D as dec, ZERO as DEC_ZERO, money as moneyText };
