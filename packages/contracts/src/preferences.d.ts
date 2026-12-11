// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — apariencia por usuario (web y teléfono).
// GET /api/preferences/appearance · PUT /api/preferences/appearance (Idempotency-Key opcional)
// y la sección `appearance` del paquete de sincronización.
// ─────────────────────────────────────────────────────────────────────────

/** Modo de color; `system` sigue al sistema operativo. */
export type ThemeMode = 'light' | 'dark' | 'system';

/**
 * Acento de la paleta fija (el orden de la cuadrícula de Ajustes lo da cada cliente).
 * `indigo` es el de la maqueta y el valor por omisión. Cada uno pasa WCAG AA en claro y
 * oscuro (web/src/styles/contrast.test.ts). Añadir uno = tipo + tokens + copia del móvil.
 */
export type ThemeAccent =
  | 'indigo'
  | 'blue'
  | 'sky'
  | 'cyan'
  | 'teal'
  | 'emerald'
  | 'violet'
  | 'fuchsia'
  | 'rose'
  | 'orange'
  | 'amber'
  | 'graphite';

export interface AppearancePreference {
  mode: ThemeMode; // por omisión 'system'
  accent: ThemeAccent; // por omisión 'indigo'
  /**
   * ISO; null = el usuario nunca la ha guardado: cada cliente conserva su modo local previo
   * (sin escrituras automáticas). Al guardar en Ajustes, el servidor manda en ambos.
   */
  updated_at: string | null;
}

/** PUT /api/preferences/appearance — ambos campos opcionales (al menos uno). */
export interface UpdateAppearanceRequest {
  mode?: ThemeMode;
  accent?: ThemeAccent;
}
