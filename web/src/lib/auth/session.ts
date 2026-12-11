import { useSyncExternalStore } from 'react';
import type { AuthUser } from '@finanzapp/contracts';
import { refreshAccessToken, setAccessToken } from '../api/client';
import { authApi } from '../api/endpoints';

// Estado de sesión de la web. El access token vive solo en memoria (client.ts);
// aquí solo el estado derivado. Al cargar la página: bootstrap() intenta
// renovar con la cookie HttpOnly → si hay sesión, carga el perfil.

export type SessionStatus = 'unknown' | 'authenticated' | 'anonymous';

interface SessionState {
  status: SessionStatus;
  user: AuthUser | null;
}

let state: SessionState = { status: 'unknown', user: null };
let bootstrapInFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: SessionState): void {
  state = next;
  for (const l of listeners) l();
}

export function getSession(): SessionState {
  return state;
}

async function loadUser(): Promise<void> {
  const user = await authApi.me();
  set({ status: 'authenticated', user });
}

// Resuelve la sesión una vez por carga de página (las rutas protegidas lo
// esperan en beforeLoad).
export function ensureSession(): Promise<void> {
  if (state.status !== 'unknown') return Promise.resolve();
  bootstrapInFlight ??= (async () => {
    try {
      if (await refreshAccessToken()) {
        await loadUser();
        return;
      }
    } catch {
      /* cae a anónimo */
    }
    setAccessToken(null);
    set({ status: 'anonymous', user: null });
  })().finally(() => {
    bootstrapInFlight = null;
  });
  return bootstrapInFlight;
}

export async function login(username: string, password: string): Promise<void> {
  const res = await authApi.login({ username, password });
  setAccessToken(res.access_token);
  await loadUser();
}

// Cierra la sesión en el servidor (borra la sesión y la cookie) y limpia el
// estado local. Si el servidor no responde, la sesión local se limpia igual.
export async function logout(): Promise<void> {
  try {
    await authApi.logout();
  } catch {
    /* best effort */
  }
  markSignedOut();
}

// Fase 3c-4: tras editar el perfil (solo el nombre; cambiar usuario/correo cierra
// todas las sesiones y se usa markSignedOut).
export function setSessionUser(user: AuthUser): void {
  if (state.status === 'authenticated') set({ status: 'authenticated', user });
}

export function markSignedOut(): void {
  setAccessToken(null);
  set({ status: 'anonymous', user: null });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): SessionState {
  return useSyncExternalStore(subscribe, getSession);
}
