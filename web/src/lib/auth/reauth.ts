import { useSyncExternalStore } from 'react';
import { authApi } from '../api/endpoints';

// Controlador del modal "Confirma tu contraseña para continuar" (Fase 3a).
// El cliente HTTP llama requestReauth() ante un 403 REAUTH_REQUIRED (una sola
// vez aunque haya varias peticiones bloqueadas) y espera: true = confirmada →
// reintenta la petición original; false = cancelada → la petición falla.
// El modal se monta en el root (portal): la pantalla NO se desmonta y el
// formulario conserva lo escrito.

let pending: ((confirmed: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function settle(confirmed: boolean): void {
  const resolve = pending;
  pending = null;
  emit();
  resolve?.(confirmed);
}

export function requestReauth(): Promise<boolean> {
  // Si ya hay uno abierto (no debería: el cliente deduplica), se cancela el
  // anterior para no dejar promesas colgadas.
  if (pending) settle(false);
  return new Promise<boolean>((resolve) => {
    pending = resolve;
    emit();
  });
}

// Envía la contraseña. Si es incorrecta, lanza (401 INVALID_PASSWORD) y el
// modal sigue abierto para mostrar el error; si es correcta, lo cierra.
export async function confirmReauth(password: string): Promise<void> {
  await authApi.reauth({ password });
  settle(true);
}

export function cancelReauth(): void {
  settle(false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useReauthOpen(): boolean {
  return useSyncExternalStore(subscribe, () => pending !== null);
}
