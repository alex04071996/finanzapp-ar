// Fix C1 — convención: ninguna búsqueda en un mapa de enums puede tronar ante
// un valor nuevo (servidor más nuevo que el APK, dato viejo en caché). Un valor
// desconocido degrada a un neutro: el valor crudo o el `fallback` indicado.

/** Etiqueta de `value` en `map`; desconocido → `fallback` (o el valor crudo); vacío → '—'. */
export function labelOf(
  map: Readonly<Record<string, string>>,
  value: string | null | undefined,
  fallback?: string,
): string {
  if (value === null || value === undefined || value === '') return fallback ?? '—';
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value]! : (fallback ?? value);
}

/** Objeto asociado a `value` (estilo, ícono…); desconocido → `fallback`. */
export function metaOf<T>(map: Readonly<Record<string, T>>, value: string | null | undefined, fallback: NoInfer<T>): T {
  return value != null && Object.prototype.hasOwnProperty.call(map, value) ? map[value]! : fallback;
}
