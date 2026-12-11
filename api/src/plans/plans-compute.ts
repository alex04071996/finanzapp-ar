import { Prisma } from '@prisma/client';
import type { PlanPurchaseOption, PlanSuggestion } from '@finanzapp/contracts';
import { clampedDate, daysInMonth, utcParts } from '../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — cálculo PURO de metas (probado en plans-compute.spec.ts).
//  - Aportación sugerida SIN rendimientos (conservador), redondeada hacia ARRIBA
//    al centavo: faltante ÷ meses restantes (del mes en curso al mes objetivo,
//    inclusive del objetivo y exclusivo del actual; mínimo 1) y faltante ÷
//    quincenas restantes (días 15 y último de mes, después de hoy y hasta la
//    fecha deseada; mínimo 1). Fecha vencida con faltante → "atrasada" y la
//    sugerencia es el faltante completo.
//  - Sin fecha: sin sugerencia; "a este ritmo" = promedio mensual neto de los 3
//    meses previos → mes estimado (si el ritmo es > 0).
//  - Comparativa: contado vs 3/6/9/12/18/24 meses SIN intereses (cuota ÷N
//    HALF_UP, la regla de las compras a meses; total = contado).
// ─────────────────────────────────────────────────────────────────────────

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
export const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const ceilCents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_UP);

export const INSTALLMENT_OPTIONS = [3, 6, 9, 12, 18, 24] as const;

const monthIndex = (d: Date) => utcParts(d).year * 12 + utcParts(d).month;

/** Quincenas (días 15 y último de mes) con fecha > today y ≤ target. */
export function fortnightsBetween(today: Date, target: Date): number {
  let n = 0;
  const a = utcParts(today);
  for (let k = 0; k < 1200; k++) {
    const y = a.year + Math.floor((a.month + k) / 12);
    const m = (a.month + k) % 12;
    const days = [clampedDate(y, m, 15), clampedDate(y, m, daysInMonth(y, m))];
    if (days[0]!.getTime() > target.getTime()) break;
    for (const d of days) if (d.getTime() > today.getTime() && d.getTime() <= target.getTime()) n++;
  }
  return n;
}

export function suggestion(input: {
  target: Prisma.Decimal;
  saved: Prisma.Decimal;
  targetDate: Date | null;
  today: Date;
  /** Aportaciones netas de los 3 meses calendario previos al actual. */
  last3Net: Prisma.Decimal;
}): PlanSuggestion {
  const remaining = Prisma.Decimal.max(ZERO, input.target.minus(input.saved));
  const empty = { monthly: null, fortnightly: null, months_left: null, fortnights_left: null, estimated_month: null, avg_monthly_last3: null };
  if (remaining.isZero()) return { pace: 'reached', ...empty };
  if (!input.targetDate) {
    const avg = input.last3Net.div(3).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    let estimated: string | null = null;
    if (avg.gt(0)) {
      const months = remaining.div(avg).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber();
      const t = utcParts(input.today);
      const d = new Date(Date.UTC(t.year, t.month + months, 1));
      estimated = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    return { ...empty, pace: 'no_date', estimated_month: estimated, avg_monthly_last3: avg.gt(0) ? money(avg) : null };
  }
  if (input.targetDate.getTime() < input.today.getTime()) {
    return { ...empty, pace: 'overdue', monthly: money(remaining), fortnightly: money(remaining), months_left: 0, fortnights_left: 0 };
  }
  const monthsLeft = Math.max(1, monthIndex(input.targetDate) - monthIndex(input.today));
  const fortnightsLeft = Math.max(1, fortnightsBetween(input.today, input.targetDate));
  return {
    ...empty,
    pace: 'on_track',
    monthly: ceilCents(remaining.div(monthsLeft)).toFixed(2),
    fortnightly: ceilCents(remaining.div(fortnightsLeft)).toFixed(2),
    months_left: monthsLeft,
    fortnights_left: fortnightsLeft,
  };
}

export function purchaseOptions(target: Prisma.Decimal): PlanPurchaseOption[] {
  return [
    { installments: 1 as const, monthly: money(target), total: money(target) },
    ...INSTALLMENT_OPTIONS.map((n) => ({
      installments: n,
      monthly: money(target.div(n)),
      total: money(target),
    })),
  ];
}

export function pctOf(saved: Prisma.Decimal, target: Prisma.Decimal): number {
  if (target.lte(0)) return 0;
  return saved.div(target).times(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

export { D as dec, ZERO as DEC_ZERO };
