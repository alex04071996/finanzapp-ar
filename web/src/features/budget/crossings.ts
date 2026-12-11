// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — cruces de umbral del presupuesto al registrar un gasto (aviso en
// pantalla, NO bloqueante). Archivo IDÉNTICO en web/src/features/budget/
// crossings.ts y mobile/src/lib/budgetCrossings.ts (prueba de igualdad en el
// móvil): sin imports de runtime.
// Antes = gastado del avance (+ `prior`: pendientes sin enviar); después = +
// los montos nuevos. Por línea con límite (la categoría y el global): el nivel
// MÁS ALTO alcanzado ahora que no lo estaba antes. Mismos umbrales que el
// servidor: 80 %, 100 % y rebasado (> límite).
// ─────────────────────────────────────────────────────────────────────────

export type CrossingLevel = 'p80' | 'p100' | 'over';

export interface CrossingLine {
  key: string; // categoría de gasto o 'GLOBAL'
  limit: string | null;
  spent: string;
}

export interface SpendEntry {
  category: string | null; // categoría de gasto o null (Sin categoría: solo global)
  amount: number;
}

export interface Crossing {
  key: string;
  level: CrossingLevel;
  pct: number; // % tras el gasto (entero hacia abajo)
}

const LEVELS: CrossingLevel[] = ['p80', 'p100', 'over'];
const cents = (v: number) => Math.round(v * 100);

function levelOf(spent: number, limit: number): number {
  if (spent > limit) return 3;
  if (spent >= limit) return 2;
  if (spent * 100 >= limit * 80) return 1;
  return 0;
}

function sumFor(key: string, entries: SpendEntry[]): number {
  return entries.filter((e) => key === 'GLOBAL' || e.category === key).reduce((a, e) => a + cents(e.amount), 0);
}

export function thresholdCrossings(
  budget: { global: CrossingLine; categories: CrossingLine[] },
  entries: SpendEntry[],
  prior: SpendEntry[] = [],
): Crossing[] {
  const out: Crossing[] = [];
  for (const l of [budget.global, ...budget.categories]) {
    if (l.limit === null) continue;
    const delta = sumFor(l.key, entries);
    if (delta === 0) continue;
    const limit = cents(Number(l.limit));
    if (limit <= 0) continue;
    const before = cents(Number(l.spent)) + sumFor(l.key, prior);
    const after = before + delta;
    const lb = levelOf(before, limit);
    const la = levelOf(after, limit);
    if (la > lb) out.push({ key: l.key, level: LEVELS[la - 1]!, pct: Math.floor((after * 100) / limit) });
  }
  return out;
}
