// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — toda lista de valores válidos sale de @finanzapp/contracts.
// contracts es SOLO de tipos (no viaja en la imagen del API), así que la lista se
// escribe como un objeto con TODAS las claves del tipo: si contracts gana un valor
// y aquí falta (o sobra uno), el API no compila. Un subconjunto intencional se
// declara con Exclude<…> explícito.
// ─────────────────────────────────────────────────────────────────────────

/** Valores de un tipo string de contracts (`Record<T, true>` exige todos y solo esos). */
export function valuesOf<T extends string>(record: Record<T, true>): T[] {
  return Object.keys(record) as T[];
}

/** Igual para uniones numéricas (`360 | 365`). */
export function numbersOf<T extends number>(record: Record<T, true>): T[] {
  return Object.keys(record).map(Number) as T[];
}

/** `true` solo si A y B son exactamente la misma unión (enum de Prisma ↔ tipo de contracts). */
export type SameUnion<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
