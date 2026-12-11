import { useQuery } from '@tanstack/react-query';
import type { BudgetMonthResponse } from '@finanzapp/contracts';
import { budgetApi } from '@/api/endpoints/budget';
import { QUERY_KEYS } from '@/constants/config';
import { categoryLabel } from '@/constants/categories';
import { thresholdCrossings, type Crossing, type SpendEntry } from '@/lib/budgetCrossings';
import { useOfflineData, useSyncStore } from './runtime';
import type { ParsedPending } from './pendingEffects';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — presupuesto en el móvil (solo lectura). En línea, GET /api/budget;
// sin conexión, la sección `budget` del paquete en caché. El aviso al registrar
// usa el avance en caché MÁS los pendientes sin enviar del mes (también en
// línea: lo que está en la cola aún no lo cuenta el servidor).
// ─────────────────────────────────────────────────────────────────────────

export function useBudget() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.BUDGET, queryFn: budgetApi.month, enabled: !offline });
  const data: BudgetMonthResponse | null = (offline ? bundle?.budget : (q.data ?? bundle?.budget)) ?? null;
  return {
    data,
    offline,
    loading: !offline && q.isLoading && !data,
    refetch: () => q.refetch(),
    // Sin conexión y sin presupuesto en caché (paquete de un servidor < v1.14.0).
    unavailable: offline && !bundle?.budget,
  };
}

/** Gastos (gasto de débito, compra y confirmación recurrente de gasto) pendientes del mes. */
export function pendingSpendEntries(active: ParsedPending[], month: string, excludeId?: string): SpendEntry[] {
  return active
    .filter((p) => p.op.id !== excludeId && (p.effect === 'debit_expense' || p.effect === 'credit_purchase') && p.date.slice(0, 7) === month)
    .map((p) => ({ category: p.category, amount: p.amountCents / 100 }));
}

const keyName = (k: string) => (k === 'GLOBAL' ? 'Global' : categoryLabel(k));

export function crossingText(c: Crossing): string {
  if (c.level === 'p80') return `${keyName(c.key)} llegó al ${c.pct} % de su límite`;
  if (c.level === 'p100') return `${keyName(c.key)} llegó a su límite`;
  return `${keyName(c.key)}: límite rebasado (${c.pct} %)`;
}

/**
 * Aviso de presupuesto para un gasto nuevo (null si no cruza nada o el gasto no es
 * del mes del avance). `budget` = caché (paquete o última respuesta).
 */
export function budgetNoticeFor(
  budget: Pick<BudgetMonthResponse, 'month' | 'global' | 'categories'> | null | undefined,
  active: ParsedPending[],
  entry: SpendEntry & { date: string },
  excludeId?: string,
): string | null {
  if (!budget || entry.date.slice(0, 7) !== budget.month) return null;
  const crossings = thresholdCrossings(budget, [entry], pendingSpendEntries(active, budget.month, excludeId));
  return crossings.length ? crossings.map(crossingText).join('\n') : null;
}

/** El avance más reciente conocido (consulta en línea o paquete), sin hooks. */
export function cachedBudget(online: BudgetMonthResponse | undefined): BudgetMonthResponse | null {
  return online ?? useSyncStore.getState().bundle?.budget ?? null;
}
