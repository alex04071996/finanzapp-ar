// Fase 12-2 — toda lista de valores válidos sale de @finanzapp/contracts (solo tipos):
// el objeto debe tener TODAS las claves del tipo; si contracts gana un valor, no compila.
export function valuesOf<T extends string>(record: Record<T, true>): T[] {
  return Object.keys(record) as T[];
}
