import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as SecureStore from 'expo-secure-store';
import type { RefreshRequest, RefreshResponse } from '@finanzapp/contracts';
import { REFRESH_TOKEN_KEY } from '@/constants/config';
import { useAuthStore } from '@/stores/auth.store';
import { useServerStore } from '@/stores/server.store';

// Base del API: el servidor configurado por el usuario (v1.2-D), leído de
// SecureStore al arrancar. useServerStore.getState() (sin hook) es el patrón de
// Zustand fuera de React. Fase 4: la app es solo Android (sin rama web).
function resolveBaseUrl(): string {
  return useServerStore.getState().serverUrl ?? '';
}

export const apiClient = axios.create({
  timeout: 10000,
  headers: { 'Content-Type': 'application/json' },
});

// ── REQUEST: baseURL dinámica + Authorization: Bearer <token> si hay sesión ──
apiClient.interceptors.request.use((config) => {
  config.baseURL = resolveBaseUrl();
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ─────────────────────────────────────────────────────────────────────────
// Fase 4 — renovación de sesión ÚNICA y compartida (arranque + interceptor).
//  - rotate=true: el servidor devuelve un refresh token NUEVO con la vigencia
//    renovada (deslizante, 30 días en móvil); se guarda en SecureStore.
//  - Una sola renovación en vuelo: llamadas simultáneas esperan la misma (con
//    rotación, dos renovaciones paralelas con el mismo token competirían).
//  - Resultado tipado: SOLO 'unauthorized' (401 del servidor) invalida la
//    sesión; un fallo de red o del servidor la CONSERVA (antes cualquier error
//    borraba el refresh token → "pide login en cada apertura").
// ─────────────────────────────────────────────────────────────────────────
export type RefreshOutcome = 'ok' | 'no_token' | 'unauthorized' | 'unreachable';

let refreshing: Promise<RefreshOutcome> | null = null;

async function doRefresh(): Promise<RefreshOutcome> {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  if (!refreshToken) return 'no_token';
  const base = resolveBaseUrl();
  if (!base) return 'unreachable'; // sin servidor configurado aún: no es un 401
  try {
    // axios "crudo" (sin interceptores) para no entrar en bucle con el 401.
    const body: RefreshRequest = { refresh_token: refreshToken, rotate: true };
    const res = await axios.post<RefreshResponse>(`${base}/api/auth/refresh`, body, { timeout: 10000 });
    if (res.data.refresh_token) {
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, res.data.refresh_token);
    }
    useAuthStore.getState().setAccessToken(res.data.access_token);
    return 'ok';
  } catch (e) {
    if (axios.isAxiosError(e) && e.response?.status === 401) {
      await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
      return 'unauthorized';
    }
    return 'unreachable';
  }
}

export function refreshSession(): Promise<RefreshOutcome> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

// Fase 6-2: una petición que se queda SIN respuesta (red, tiempo agotado) avisa al
// motor offline para pasar a "sin conexión" de inmediato (sin esperar al health).
const networkFailureListeners = new Set<() => void>();
export function onNetworkFailure(listener: () => void): () => void {
  networkFailureListeners.add(listener);
  return () => networkFailureListeners.delete(listener);
}

// ── RESPONSE: 401 → renovar y reintentar la request original una vez ──
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    if (!error.response && !axios.isCancel(error)) networkFailureListeners.forEach((l) => l());
    const original = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined;
    const status = error.response?.status;
    const url = original?.url ?? '';

    if (status === 401 && original && !original._retry && !url.includes('/auth/login')) {
      original._retry = true;
      const outcome = await refreshSession();
      if (outcome === 'ok') {
        original.headers.Authorization = `Bearer ${useAuthStore.getState().accessToken}`;
        // Si el arranque fue sin red, el perfil aún no está cargado.
        if (!useAuthStore.getState().user) void useAuthStore.getState().refreshUser().catch(() => {});
        return apiClient(original);
      }
      // Sesión rechazada por el servidor (o sin token): a login. Con un fallo de
      // red se conserva la sesión y el error llega a la pantalla (reintentar).
      if (outcome === 'unauthorized' || outcome === 'no_token') {
        useAuthStore.getState().clearAuth();
      }
    }
    return Promise.reject(error);
  },
);
