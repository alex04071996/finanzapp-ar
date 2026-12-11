import { useSyncExternalStore } from 'react';
import type { AppearancePreference, ThemeAccent, ThemeMode } from '@finanzapp/contracts';

// Registro de temas. Cada tema = un bloque [data-theme="<nombre>"] en
// src/styles/tokens.css + una entrada aquí con su esquema (decide la variante
// `dark:` y color-scheme). Añadir un tema NO toca componentes.
// public/theme-init.js replica el mapa nombre→esquema y la lista de acentos (lo
// verifica theme.test.ts) porque corre antes de cargar el bundle.
export const THEMES = {
  light: { label: 'Claro', scheme: 'light' },
  dark: { label: 'Oscuro', scheme: 'dark' },
} as const satisfies Record<string, { label: string; scheme: 'light' | 'dark' }>;

export type ThemeName = keyof typeof THEMES;
export type ThemePreference = ThemeMode; // ThemeName | 'system'

// Fase 12-2 — acentos (ThemeAccent de contracts; Record = todos y solo esos). El orden es el
// de la cuadrícula de Ajustes; cada uno tiene sus bloques en tokens.css (contrast.test.ts).
export const ACCENTS: Record<ThemeAccent, { label: string }> = {
  indigo: { label: 'Índigo' },
  blue: { label: 'Azul' },
  sky: { label: 'Cielo' },
  cyan: { label: 'Cian' },
  teal: { label: 'Turquesa' },
  emerald: { label: 'Esmeralda' },
  violet: { label: 'Violeta' },
  fuchsia: { label: 'Fucsia' },
  rose: { label: 'Rosa' },
  orange: { label: 'Naranja' },
  amber: { label: 'Ámbar' },
  graphite: { label: 'Grafito' },
};
export const ACCENT_IDS = Object.keys(ACCENTS) as ThemeAccent[];
export const DEFAULT_ACCENT: ThemeAccent = 'indigo';

// Copia local SOLO como caché del servidor (para pintar sin destello antes de la sesión).
export const THEME_STORAGE_KEY = 'fz-theme';
export const ACCENT_STORAGE_KEY = 'fz-accent';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function isThemeName(value: string | null): value is ThemeName {
  return value !== null && Object.hasOwn(THEMES, value);
}
export function isAccent(value: string | null): value is ThemeAccent {
  return value !== null && Object.hasOwn(ACCENTS, value);
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* almacenamiento no disponible: el tema aplica igual en esta pestaña */
  }
}

export function readPreference(): ThemePreference {
  const stored = read(THEME_STORAGE_KEY);
  return isThemeName(stored) ? stored : 'system';
}
export function readAccent(): ThemeAccent {
  const stored = read(ACCENT_STORAGE_KEY);
  return isAccent(stored) ? stored : DEFAULT_ACCENT;
}

export function resolveTheme(pref: ThemePreference): ThemeName {
  if (pref !== 'system') return pref;
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

function apply(): void {
  const theme = resolveTheme(state.mode);
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-scheme', THEMES[theme].scheme);
  root.setAttribute('data-accent', state.accent);
}

// ── Store mínimo: { modo, acento } vigentes en esta pestaña ──
export interface Appearance {
  mode: ThemePreference;
  accent: ThemeAccent;
}
let state: Appearance =
  typeof window === 'undefined' ? { mode: 'system', accent: DEFAULT_ACCENT } : { mode: readPreference(), accent: readAccent() };
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function getAppearance(): Appearance {
  return state;
}

/** Aplica y guarda en la caché local (no toca el servidor: eso es useSaveAppearance). */
export function setLocalAppearance(patch: Partial<Appearance>): void {
  state = { ...state, ...patch };
  write(THEME_STORAGE_KEY, state.mode);
  write(ACCENT_STORAGE_KEY, state.accent);
  apply();
  emit();
}

/**
 * Lo guardado en el servidor manda. Mientras el usuario nunca lo haya guardado
 * (`updated_at` null) se respeta el modo local previo, sin escrituras automáticas.
 */
export function applyServerAppearance(pref: AppearancePreference): void {
  if (pref.updated_at === null) return;
  if (pref.mode === state.mode && pref.accent === state.accent) return;
  setLocalAppearance({ mode: pref.mode, accent: pref.accent });
}

// En modo "sistema", seguir los cambios del SO en vivo.
if (typeof window !== 'undefined') {
  window.matchMedia(DARK_QUERY).addEventListener('change', () => {
    if (state.mode === 'system') {
      apply();
      emit();
    }
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, () => state);
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, () => state.mode);
}
