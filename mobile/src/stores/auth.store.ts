import { create } from 'zustand';
import type { AuthUser } from '@finanzapp/contracts';
import { refreshSession } from '@/api/client';
import { authApi } from '@/api/endpoints/auth';
import { getDeviceId } from '@/lib/deviceId';
import { useLockStore } from './lock.store';
import { REFRESH_TOKEN_KEY } from '@/constants/config';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { clearOfflineCache, currentCounts, rememberUserId } from '@/offline/runtime';
import { logoutBlockMessage } from '@/offline/pendingEffects';

// Fase 6-3: cerrar sesión con pendientes o por revisar está bloqueado hasta
// sincronizarlos o descartarlos explícitamente.
export class LogoutBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogoutBlockedError';
  }
}

interface AuthState {
  accessToken: string | null; // solo en memoria, nunca se persiste
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  initialize: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  // Fase 6-3: lanza LogoutBlockedError si hay pendientes o por revisar (decisión d).
  // `force`: solo cuando el SERVIDOR ya cerró las sesiones (cambio de credenciales).
  logout: (opts?: { force?: boolean }) => Promise<void>;
  refreshUser: () => Promise<void>; // recarga user (tras editar perfil)
  setAccessToken: (token: string) => void;
  clearAuth: () => void; // reset local (lo usa el interceptor 401)
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  isLoading: true,
  isAuthenticated: false,

  setAccessToken: (token) =>
    set({ accessToken: token, isAuthenticated: token !== null }),

  clearAuth: () =>
    set({ accessToken: null, user: null, isAuthenticated: false }),

  // Al arrancar (el root lo llama DESPUÉS de cargar la URL del servidor):
  // restaura la sesión con el refresh token guardado (Fase 4):
  //  - ok → con sesión; el perfil se carga (si falla, se reintenta luego).
  //  - unauthorized/no_token → a login (solo un 401 borra el token).
  //  - unreachable (sin red / servidor caído) → se CONSERVA la sesión y se entra;
  //    el interceptor renueva el access token con la primera petición que dé 401.
  async initialize() {
    try {
      const outcome = await refreshSession();
      if (outcome === 'ok') {
        set({ isAuthenticated: true });
        try {
          const user = await authApi.me();
          set({ user });
          await rememberUserId(user.id);
        } catch {
          /* sin red momentánea: el perfil se recarga tras la próxima renovación */
        }
      } else if (outcome === 'unreachable') {
        const hasToken = (await SecureStore.getItemAsync(REFRESH_TOKEN_KEY)) !== null;
        set({ isAuthenticated: hasToken });
      } else {
        set({ accessToken: null, user: null, isAuthenticated: false });
      }
    } finally {
      set({ isLoading: false });
    }
  },

  async login(username, password) {
    // Fase 4: device_id → este login reemplaza la sesión anterior del teléfono.
    const res = await authApi.login(username, password, await getDeviceId());
    set({ accessToken: res.access_token, isAuthenticated: true });
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, res.refresh_token);
    // Fase 5: quien acaba de escribir su contraseña no necesita la huella ahora.
    useLockStore.getState().markUnlocked();
    const user = await authApi.me();
    set({ user });
    await rememberUserId(user.id);
  },

  async logout(opts = {}) {
    if (!opts.force) {
      const block = logoutBlockMessage(await currentCounts());
      if (block) throw new LogoutBlockedError(block);
    }
    try {
      await authApi.logout();
    } catch {
      /* no bloquear el logout local si el API falla */
    }
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
    // Fase 5: los avisos programados llevan montos; sin sesión no deben quedar.
    await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
    // Fase 6-2: la caché offline (saldos y movimientos) no queda sin sesión. Los
    // pendientes se conservan (la 6-3 bloqueará el cierre de sesión con pendientes).
    await clearOfflineCache().catch((e) => console.warn('[logout] caché offline', e));
    set({ accessToken: null, user: null, isAuthenticated: false });
  },

  // Recarga el perfil sin tocar la sesión (tras editar nombre/correo).
  async refreshUser() {
    const user = await authApi.me();
    set({ user });
    await rememberUserId(user.id);
  },
}));
