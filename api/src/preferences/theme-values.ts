import type { ThemeAccent, ThemeMode } from '@finanzapp/contracts';
import { valuesOf } from '../common/contract-values';

// Fase 12-2 — valores válidos de la apariencia: salen de contracts (falta uno → no compila).
export const THEME_MODES = valuesOf<ThemeMode>({ light: true, dark: true, system: true });
export const THEME_ACCENTS = valuesOf<ThemeAccent>({
  indigo: true, blue: true, sky: true, cyan: true, teal: true, emerald: true,
  violet: true, fuchsia: true, rose: true, orange: true, amber: true, graphite: true,
});
export const DEFAULT_THEME_MODE: ThemeMode = 'system';
export const DEFAULT_THEME_ACCENT: ThemeAccent = 'indigo';
