import { Prisma } from '@prisma/client';
import type {
  JobKind,
  StatsCategoryRow,
  StatsExtraRow,
  StatsExpenseKey,
  StatsIncomeKey,
  StatsIncomeRow,
  StatsReference,
} from '@finanzapp/contracts';
import { EXTRA_INCOME_CATEGORIES } from '../common/category-labels';

// Fase 7a-2 — cálculo puro sobre los agregados mensuales (sin BD): variaciones,
// promedios, porcentajes y top 5. Probado en stats-compute.spec.ts.

export const ZERO = new Prisma.Decimal(0);
const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
export const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

export interface MonthAgg {
  expenseByCat: Map<StatsExpenseKey, Prisma.Decimal>;
  incomeByCat: Map<StatsIncomeKey, Prisma.Decimal>;
  credit: Prisma.Decimal;
  debit: Prisma.Decimal;
  cashback: Prisma.Decimal;
  unregistered: Prisma.Decimal;
}

export function emptyAgg(): MonthAgg {
  return { expenseByCat: new Map(), incomeByCat: new Map(), credit: ZERO, debit: ZERO, cashback: ZERO, unregistered: ZERO };
}

export const sumMap = <K>(m: Map<K, Prisma.Decimal>) => [...m.values()].reduce((a, b) => a.plus(b), ZERO);
export const expenseOf = (a: MonthAgg) => sumMap(a.expenseByCat);
export const incomeOf = (a: MonthAgg) => sumMap(a.incomeByCat);

// ── Meses 'YYYY-MM' ──
export const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const date = new Date(Date.UTC(y, m, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}
export function monthStart(month: string): string {
  return `${month}-01`;
}
export function monthEnd(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

// % con 2 decimales; base 0 → null.
export function pct(part: Prisma.Decimal, base: Prisma.Decimal): string | null {
  if (base.isZero()) return null;
  return money(part.div(base).times(100));
}
export const share = (part: Prisma.Decimal, total: Prisma.Decimal) => pct(part, total) ?? '0.00';

export function reference(current: Prisma.Decimal, ref: Prisma.Decimal | null): StatsReference {
  if (ref === null) return { amount: null, delta: null, delta_pct: null };
  return { amount: money(ref), delta: money(current.minus(ref)), delta_pct: pct(current.minus(ref), ref) };
}

// Meses previos (M−3..M−1) que cuentan para el promedio: solo desde el primer mes con datos.
export function avgMonths(month: string, firstMonth: string | null): string[] {
  if (!firstMonth) return [];
  return [addMonths(month, -3), addMonths(month, -2), addMonths(month, -1)].filter((m) => m >= firstMonth);
}

// Promedio (HALF_UP a centavos) del valor en esos meses; sin meses → null.
export function average(months: string[], valueOf: (m: string) => Prisma.Decimal): Prisma.Decimal | null {
  if (!months.length) return null;
  const sum = months.reduce((a, m) => a.plus(valueOf(m)), ZERO);
  return sum.div(months.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function categoryRows(
  month: string,
  aggs: Map<string, MonthAgg>,
  firstMonth: string | null,
): StatsCategoryRow[] {
  const cur = aggs.get(month) ?? emptyAgg();
  const prevMonth = addMonths(month, -1);
  const hasPrev = !!firstMonth && prevMonth >= firstMonth;
  const prev = aggs.get(prevMonth) ?? emptyAgg();
  const avg = avgMonths(month, firstMonth);
  const total = expenseOf(cur);
  // Categorías con gasto este mes o el anterior (las que bajaron a 0 también se ven).
  const keys = new Set<StatsExpenseKey>([...cur.expenseByCat.keys(), ...(hasPrev ? prev.expenseByCat.keys() : [])]);
  const rows = [...keys].map((k) => {
    const amount = cur.expenseByCat.get(k) ?? ZERO;
    const prevAmount = hasPrev ? (prev.expenseByCat.get(k) ?? ZERO) : null;
    const avgAmount = average(avg, (m) => aggs.get(m)?.expenseByCat.get(k) ?? ZERO);
    return {
      sort: [amount, prevAmount ?? ZERO] as const,
      row: {
        category: k,
        amount: money(amount),
        share: share(amount, total),
        prev: reference(amount, prevAmount),
        avg3: reference(amount, avgAmount),
      },
    };
  });
  rows.sort((a, b) => b.sort[0].comparedTo(a.sort[0]) || b.sort[1].comparedTo(a.sort[1]) || String(a.row.category).localeCompare(String(b.row.category)));
  return rows.map((r) => r.row);
}

export function incomeRows(agg: MonthAgg): StatsIncomeRow[] {
  const total = incomeOf(agg);
  return [...agg.incomeByCat.entries()]
    .sort((a, b) => b[1].comparedTo(a[1]) || String(a[0]).localeCompare(String(b[0])))
    .map(([category, amount]) => ({ category, amount: money(amount), share: share(amount, total) }));
}

// Fase 11-1: ingreso EXTRA del mes (fuentes Trabajo independiente + Venta) y su % del total.
export function extraOf(agg: MonthAgg): Prisma.Decimal {
  return EXTRA_INCOME_CATEGORIES.reduce((a, k) => a.plus(agg.incomeByCat.get(k) ?? ZERO), ZERO);
}

// Fase 11-2: el ingreso extra del mes desglosado por tipo y por origen del trabajo. Cada
// desglose suma exactamente `extra`: lo que no viene de un trabajo es la fila key null
// ("Sin trabajo"); un trabajo sin origen es key '' ("Sin origen"). Filas en 0 se omiten.
export interface ExtraJobRow {
  kind: string;
  origin: string | null;
  amount: string;
}
export function extraBreakdown(
  extra: Prisma.Decimal,
  rows: ExtraJobRow[],
): { by_kind: StatsExtraRow<JobKind | null>[]; by_origin: StatsExtraRow<string | null>[] } {
  const byKind = new Map<JobKind | null, Prisma.Decimal>();
  const byOrigin = new Map<string, { key: string; amount: Prisma.Decimal }>();
  let jobs = ZERO;
  for (const r of rows) {
    const a = new Prisma.Decimal(r.amount);
    jobs = jobs.plus(a);
    const k = r.kind as JobKind;
    byKind.set(k, (byKind.get(k) ?? ZERO).plus(a));
    const o = (r.origin ?? '').trim();
    const ok = o.toLocaleLowerCase('es');
    const prev = byOrigin.get(ok);
    byOrigin.set(ok, { key: prev?.key ?? o, amount: (prev?.amount ?? ZERO).plus(a) });
  }
  const rest = extra.minus(jobs);
  const out = <K>(entries: [K, Prisma.Decimal][]): StatsExtraRow<K>[] =>
    [...entries, [null as K, rest] as [K, Prisma.Decimal]]
      .filter(([, v]) => !v.isZero())
      .sort((a, b) => b[1].comparedTo(a[1]) || String(a[0] ?? '~').localeCompare(String(b[0] ?? '~')))
      .map(([key, v]) => ({ key, amount: money(v), share: share(v, extra) }));
  return {
    by_kind: out([...byKind.entries()]),
    by_origin: out<string | null>([...byOrigin.values()].map((x) => [x.key, x.amount])),
  };
}

// Top 5 categorías de gasto de la ventana (por total positivo) + 'OTHER' = resto.
export function topCategories(months: string[], aggs: Map<string, MonthAgg>, n = 5): StatsExpenseKey[] {
  const totals = new Map<StatsExpenseKey, Prisma.Decimal>();
  for (const m of months) {
    for (const [k, v] of aggs.get(m)?.expenseByCat ?? []) totals.set(k, (totals.get(k) ?? ZERO).plus(v));
  }
  return [...totals.entries()]
    .filter(([, v]) => v.greaterThan(0))
    .sort((a, b) => b[1].comparedTo(a[1]) || String(a[0]).localeCompare(String(b[0])))
    .slice(0, n)
    .map(([k]) => k);
}

export { D };
