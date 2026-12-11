import type { QueryClient } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — refresco CENTRALIZADO tras cualquier operación (crear, editar,
// borrar, confirmar, omitir, pagar, sincronizar). Antes cada pantalla elegía qué
// invalidar y algunas olvidaban el presupuesto (bug: borrar un gasto no
// actualizaba la tarjeta del Inicio). Regla (ARCHITECTURE §7): las pantallas NO
// llaman `invalidateQueries`; llaman `afterOperation()` (guarda en
// src/components/__tests__/refresh8b1.test.ts).
//  - Se invalidan TODAS las consultas de datos (solo se vuelven a pedir las que
//    están en pantalla); se conservan las de configuración y sesión.
//  - Con conexión, se renueva el paquete de sync en segundo plano (la vista sin
//    conexión y los avisos con caché quedan al día).
// ─────────────────────────────────────────────────────────────────────────

/** Claves raíz que NO cambian por una operación de dinero. */
export const STABLE_QUERY_ROOTS = new Set(['auth', 'admin', 'instance-config']);

export function invalidateDataQueries(qc: QueryClient = queryClient): Promise<void> {
  return qc.invalidateQueries({ predicate: (q) => !STABLE_QUERY_ROOTS.has(String(q.queryKey[0])) });
}

let bundleRefresher: (() => Promise<void>) | null = null;
/** runtime.ts registra aquí cómo renovar el paquete (evita una importación circular). */
export function setBundleRefresher(fn: (() => Promise<void>) | null): void {
  bundleRefresher = fn;
}

export async function afterOperation(qc: QueryClient = queryClient): Promise<void> {
  await invalidateDataQueries(qc);
  if (bundleRefresher) void bundleRefresher().catch(() => {});
}
