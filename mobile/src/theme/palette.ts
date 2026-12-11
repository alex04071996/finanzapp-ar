import type { ThemeAccent } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — colores del tema en el teléfono. COPIA de los acentos de
// web/src/styles/tokens.css (capa 2b): la prueba `palette.test.ts` verifica que
// son iguales y que pasan el contraste contra los fondos del teléfono. El
// Record exige todos los ThemeAccent de contracts.
//   fill = relleno de botones (y bordes de acento) · on = texto sobre el relleno
//   ink  = acento como texto
// Estados (éxito/peligro/aviso): `ink` para texto, puntos y barras (cambia con el
// modo); `fill` para relleno con texto blanco (igual en ambos modos). Son los de
// la web (--positive/--negative/--warning y el contador de alertas).
// ─────────────────────────────────────────────────────────────────────────

export type Scheme = 'light' | 'dark';
export interface AccentColors {
  fill: string;
  on: string;
  ink: string;
}

const WHITE = '#ffffff';
const DARK = '#0d1218';

export const ACCENTS: Record<ThemeAccent, { label: string; light: AccentColors; dark: AccentColors }> = {
  indigo: { label: 'Índigo', light: { fill: '#5b5bd6', on: WHITE, ink: '#4747c2' }, dark: { fill: '#6e6ef0', on: DARK, ink: '#9c9cf7' } },
  blue: { label: 'Azul', light: { fill: '#1a56db', on: WHITE, ink: '#1a56db' }, dark: { fill: '#60a5fa', on: DARK, ink: '#93c5fd' } },
  sky: { label: 'Cielo', light: { fill: '#0369a1', on: WHITE, ink: '#0369a1' }, dark: { fill: '#38bdf8', on: DARK, ink: '#7dd3fc' } },
  cyan: { label: 'Cian', light: { fill: '#0e7490', on: WHITE, ink: '#0e7490' }, dark: { fill: '#22d3ee', on: DARK, ink: '#67e8f9' } },
  teal: { label: 'Turquesa', light: { fill: '#0f766e', on: WHITE, ink: '#0f766e' }, dark: { fill: '#2dd4bf', on: DARK, ink: '#5eead4' } },
  emerald: { label: 'Esmeralda', light: { fill: '#047857', on: WHITE, ink: '#047857' }, dark: { fill: '#34d399', on: DARK, ink: '#6ee7b7' } },
  violet: { label: 'Violeta', light: { fill: '#7c3aed', on: WHITE, ink: '#6d28d9' }, dark: { fill: '#a78bfa', on: DARK, ink: '#c4b5fd' } },
  fuchsia: { label: 'Fucsia', light: { fill: '#a21caf', on: WHITE, ink: '#a21caf' }, dark: { fill: '#e879f9', on: DARK, ink: '#f0abfc' } },
  rose: { label: 'Rosa', light: { fill: '#e11d48', on: WHITE, ink: '#be123c' }, dark: { fill: '#fb7185', on: DARK, ink: '#fda4af' } },
  orange: { label: 'Naranja', light: { fill: '#c2410c', on: WHITE, ink: '#c2410c' }, dark: { fill: '#fb923c', on: DARK, ink: '#fdba74' } },
  amber: { label: 'Ámbar', light: { fill: '#b45309', on: WHITE, ink: '#b45309' }, dark: { fill: '#fbbf24', on: DARK, ink: '#fcd34d' } },
  graphite: { label: 'Grafito', light: { fill: '#334155', on: WHITE, ink: '#334155' }, dark: { fill: '#cbd5e1', on: DARK, ink: '#cbd5e1' } },
};
export const ACCENT_IDS = Object.keys(ACCENTS) as ThemeAccent[];
export const DEFAULT_ACCENT: ThemeAccent = 'indigo';

export const STATUS: Record<Scheme, { success: string; danger: string; warning: string }> = {
  light: { success: '#047857', danger: '#b91c1c', warning: '#b45309' },
  dark: { success: '#34d399', danger: '#f87171', warning: '#fbbf24' },
};
export const STATUS_FILL = { success: '#047857', danger: '#dc2626', warning: '#b45309' } as const;

/** Fondos del teléfono sobre los que va texto o un relleno (validados en palette.test.ts). */
const SURFACES_LIGHT = ['#f9fafb', '#ffffff', '#f3f4f6'] as const;
export const SURFACES: Record<Scheme, string[]> = {
  light: [...SURFACES_LIGHT], // bg-surface, bg-white/card, bg-gray-100
  dark: ['#111827', '#1f2937'], // bg-gray-900, bg-gray-800 (tarjetas)
};

/** Fase 12-3 — borde de controles de formulario (inputs y opciones), ≥ 3:1 contra los fondos. */
export const CONTROL_BORDER: Record<Scheme, string> = { light: '#6b7280', dark: '#9ca3af' }; // gris 500 / gris 400
/** Fondos de un control (el input oscuro es gris 700). */
export const CONTROL_SURFACES: Record<Scheme, string[]> = { light: [...SURFACES_LIGHT], dark: ['#111827', '#1f2937', '#374151'] };

export interface ThemeColors {
  primary: string;
  onPrimary: string;
  accent: string;
  success: string;
  danger: string;
  warning: string;
}

export function themeColors(scheme: Scheme, accent: ThemeAccent): ThemeColors {
  const a = (ACCENTS[accent] ?? ACCENTS[DEFAULT_ACCENT])[scheme];
  return { primary: a.fill, onPrimary: a.on, accent: a.ink, ...STATUS[scheme] };
}

const rgb = (hex: string) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ');
};

/** Variables CSS de NativeWind (`rgb(var(--c-x) / <alpha-value>)` en tailwind.config.js). */
export function themeVars(scheme: Scheme, accent: ThemeAccent): Record<string, string> {
  const c = themeColors(scheme, accent);
  return {
    '--c-primary': rgb(c.primary),
    '--c-on-primary': rgb(c.onPrimary),
    '--c-accent': rgb(c.accent),
    '--c-success': rgb(c.success),
    '--c-danger': rgb(c.danger),
    '--c-warning': rgb(c.warning),
    '--c-success-fill': rgb(STATUS_FILL.success),
    '--c-danger-fill': rgb(STATUS_FILL.danger),
    '--c-warning-fill': rgb(STATUS_FILL.warning),
    '--c-control': rgb(CONTROL_BORDER[scheme]),
  };
}
