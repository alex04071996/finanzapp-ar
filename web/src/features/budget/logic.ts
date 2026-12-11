import type { BudgetKey, BudgetLine, BudgetStatus, StatsExpenseKey } from '@finanzapp/contracts';
import { categoryLabel } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — lógica pura del presupuesto en la web (textos y estados). Los
// cruces de umbral viven en crossings.ts (archivo idéntico en el móvil).
// ─────────────────────────────────────────────────────────────────────────

export const STATUS_TEXT: Record<BudgetStatus, string> = {
  none: 'Sin límite',
  ok: 'En rango',
  near: 'Cerca del límite',
  reached: 'Al límite',
  over: 'Excedido',
};

export const budgetKeyLabel = (k: BudgetKey | StatsExpenseKey): string =>
  k === 'GLOBAL' ? 'Global' : k === 'NONE' ? categoryLabel(null) : categoryLabel(k);

/** Texto del estado; si se rebasó, con el monto ("Excedido por $120.00"). */
export function statusText(l: Pick<BudgetLine, 'status' | 'available'>, money: (v: string | number) => string): string {
  if (l.status === 'over' && l.available !== null) return `Excedido por ${money(Math.abs(Number(l.available)))}`;
  return STATUS_TEXT[l.status] ?? l.status;
}

// Cruces de umbral: crossings.ts (idéntico en el móvil).
export { thresholdCrossings, type Crossing, type SpendEntry } from './crossings';
import type { Crossing } from './crossings';

/** "Supermercado llegó al 84 % de su límite" / "…llegó a su límite" / "Global: límite rebasado (112 %)". */
export function crossingText(c: Crossing): string {
  const name = budgetKeyLabel(c.key as BudgetKey);
  if (c.level === 'p80') return `${name} llegó al ${c.pct} % de su límite`;
  if (c.level === 'p100') return `${name} llegó a su límite`;
  return `${name}: límite rebasado (${c.pct} %)`;
}

/** Aviso NO bloqueante para el mensaje de éxito del registro (null si no cruza nada). */
export function budgetNotice(crossings: Crossing[]): string | null {
  if (!crossings.length) return null;
  return `Aviso de presupuesto: ${crossings.map(crossingText).join('; ')}.`;
}

/** Ancho de la barra (0–100) de una parte sobre el límite. */
export const barPct = (part: number, limit: number) => (limit > 0 ? Math.max(0, Math.min(100, (part / limit) * 100)) : 0);
