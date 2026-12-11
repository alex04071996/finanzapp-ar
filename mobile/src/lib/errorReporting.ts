import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import type { ClientErrorsRequest, ClientErrorsResponse } from '@finanzapp/contracts';
import { apiClient } from '@/api/client';
import { getAppDb } from '@/db/appDb';
import { buildClientError, flushClientErrors, insertClientError, type ErrorContext } from '@/offline/clientErrors';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — errores atrapados en el móvil:
// - los error boundary de cada pantalla (components/errors/ScreenErrorBoundary)
//   y el manejador global de JS los guardan aquí (base local cifrada);
// - `sendClientErrors()` los envía al sincronizar (runtime.syncNow).
// Nada de esto puede lanzar: un fallo al registrar un error no debe causar otro.
// ─────────────────────────────────────────────────────────────────────────

let currentScreen: string | null = null;

/** Plantilla de ruta visible (p. ej. `(app)/credit/[cardId]`), sin parámetros. */
export function setCurrentScreen(screen: string | null): void {
  currentScreen = screen;
}

export const appVersion = (): string => Constants.expoConfig?.version ?? '?';

export async function recordClientError(thrown: unknown, ctx: Partial<ErrorContext> = {}): Promise<void> {
  try {
    const rec = buildClientError(
      thrown,
      { screen: ctx.screen ?? currentScreen, fatal: ctx.fatal ?? false, source: ctx.source ?? 'global', componentStack: ctx.componentStack },
      { id: Crypto.randomUUID(), now: new Date(), appVersion: appVersion() },
    );
    await insertClientError(await getAppDb(), rec);
  } catch (e) {
    console.warn('[errores] no se pudo guardar el error:', e instanceof Error ? e.message : e);
  }
}

export async function sendClientErrors(): Promise<void> {
  try {
    const r = await flushClientErrors(await getAppDb(), async (body: ClientErrorsRequest) => {
      await apiClient.post<ClientErrorsResponse>('/api/client-errors', body, { headers: { 'X-Background': '1' } });
    });
    if (r.sent > 0) console.log(`[errores] enviados: ${r.sent}`);
  } catch (e) {
    console.warn('[errores] envío fallido:', e instanceof Error ? e.message : e);
  }
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler(): GlobalHandler;
  setGlobalHandler(h: GlobalHandler): void;
}

let installed = false;

/**
 * Manejador global de JS: guarda el error y luego llama al de React Native. Si es
 * fatal (el que cerraría la app), espera a lo más 500 ms a que se guarde.
 */
export function installGlobalErrorHandler(): void {
  const eu = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (installed || !eu) return;
  installed = true;
  const previous = eu.getGlobalHandler();
  eu.setGlobalHandler((error, isFatal) => {
    const saving = recordClientError(error, { fatal: !!isFatal, source: 'global' });
    if (!isFatal) {
      previous(error, isFatal);
      return;
    }
    void Promise.race([saving, new Promise((r) => setTimeout(r, 500))]).finally(() => previous(error, isFatal));
  });
}
