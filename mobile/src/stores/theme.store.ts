import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import type { AppearancePreference, ThemeAccent, ThemeMode } from '@finanzapp/contracts';
import { ACCENT_KEY, THEME_KEY } from '@/constants/config';
import { ACCENTS, DEFAULT_ACCENT } from '@/theme/palette';

// ─────────────────────────────────────────────────────────────────────────
// Modo (claro / oscuro / sistema) y, desde la Fase 12-2, acento. La preferencia vive en el
// usuario (servidor; llega en el paquete). SecureStore guarda la última conocida para
// pintar al abrir y sin conexión. Mientras el usuario nunca la haya guardado
// (`updated_at` null) se respeta el modo local previo.
// ─────────────────────────────────────────────────────────────────────────

export type ThemePreference = ThemeMode;

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}
export function isAccent(value: string | null | undefined): value is ThemeAccent {
  return typeof value === 'string' && Object.hasOwn(ACCENTS, value);
}

interface ThemeState {
  preference: ThemePreference;
  accent: ThemeAccent;
  isLoading: boolean;
  loadPreference: () => Promise<void>;
  /** Aplica y guarda la caché local (el servidor se actualiza aparte, en Ajustes). */
  setLocal: (patch: { preference?: ThemePreference; accent?: ThemeAccent }) => Promise<void>;
  /** Lo guardado en el servidor manda (si alguna vez se guardó). */
  applyServer: (pref: AppearancePreference | undefined) => Promise<void>;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: 'system',
  accent: DEFAULT_ACCENT,
  isLoading: true,

  async loadPreference() {
    try {
      const [stored, accent] = await Promise.all([SecureStore.getItemAsync(THEME_KEY), SecureStore.getItemAsync(ACCENT_KEY)]);
      set({
        preference: isThemePreference(stored) ? stored : 'system',
        accent: isAccent(accent) ? accent : DEFAULT_ACCENT,
        isLoading: false,
      });
    } catch {
      set({ preference: 'system', accent: DEFAULT_ACCENT, isLoading: false });
    }
  },

  async setLocal(patch) {
    const next = { preference: patch.preference ?? get().preference, accent: patch.accent ?? get().accent };
    set(next);
    try {
      await Promise.all([SecureStore.setItemAsync(THEME_KEY, next.preference), SecureStore.setItemAsync(ACCENT_KEY, next.accent)]);
    } catch {
      /* sin almacenamiento: aplica en esta sesión */
    }
  },

  async applyServer(pref) {
    if (!pref || pref.updated_at === null) return;
    const accent = isAccent(pref.accent) ? pref.accent : DEFAULT_ACCENT;
    if (pref.mode === get().preference && accent === get().accent) return;
    await get().setLocal({ preference: pref.mode, accent });
  },
}));
