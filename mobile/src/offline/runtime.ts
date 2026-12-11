import axios from 'axios';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import type { SyncBundleResponse } from '@finanzapp/contracts';
import { apiClient, onNetworkFailure, refreshSession } from '@/api/client';
import { REFRESH_TOKEN_KEY, USER_ID_KEY } from '@/constants/config';
import { getAppDb } from '@/db/appDb';
import { useAuthStore } from '@/stores/auth.store';
import { useServerStore } from '@/stores/server.store';
import { createSyncEngine, messageText, retryDelayMs, type SendResult, type SyncEngine } from './engine';
import { useMemo } from 'react';
import {
  clearCache,
  counts,
  discardPending,
  getCachedBundle,
  insertPending,
  listForUser,
  putCachedBundle,
  replacePending,
  type Replacement,
} from './repo';
import { parsePending, type ParsedPending } from './pendingEffects';
import type { PendingOp, PendingType } from './types';
import { subFromJwt } from './jwt';
import { sendClientErrors } from '@/lib/errorReporting';
import { parseEnvironment } from '@/lib/serverEnv';
import { invalidateDataQueries, setBundleRefresher } from './refresh';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — offline del móvil en ejecución (React Native):
//  - "En línea" = GET /api/health responde en ≤ 4 s (no el estado de red del
//    sistema). Sin conexión se vuelve a comprobar cada 30 s (app en primer
//    plano); una petición sin respuesta pasa a "sin conexión" al instante.
//  - Caché: GET /api/sync/bundle con If-None-Match en la base cifrada (304 no
//    reescribe nada). Sin servidor, las pantallas leen el paquete.
//  - Motor: envía los pendientes con su Idempotency-Key (engine.ts); tras un fallo
//    transitorio reintenta con espera creciente (15 s … 15 min).
// ─────────────────────────────────────────────────────────────────────────

export const HEALTH_TIMEOUT_MS = 4000;
export const OFFLINE_RECHECK_MS = 30_000;
export const BUNDLE_MIN_INTERVAL_MS = 5 * 60_000;

export type Connection = 'unknown' | 'online' | 'offline';

interface SyncState {
  connection: Connection;
  syncing: boolean;
  pending: number;
  review: number;
  lastSyncAt: number | null;
  lastError: string | null;
  bundle: SyncBundleResponse | null;
  bundleFetchedAt: number | null; // cuándo se descargó (200)
  bundleVerifiedAt: number | null; // último 304 (solo en memoria)
  pendingOps: PendingOp[]; // Fase 6-3: todos los del usuario (pendientes y por revisar)
}

export const useSyncStore = create<SyncState>(() => ({
  connection: 'unknown',
  syncing: false,
  pending: 0,
  review: 0,
  lastSyncAt: null,
  lastError: null,
  bundle: null,
  bundleFetchedAt: null,
  bundleVerifiedAt: null,
  pendingOps: [],
}));

// Fase 6-3: pendientes ya interpretados (montos, cuentas, tarjetas) para listas,
// "Con pendientes" y avisos.
export function usePendings(): { all: ParsedPending[]; active: ParsedPending[]; review: ParsedPending[] } {
  const ops = useSyncStore((s) => s.pendingOps);
  // Fase 8a-1: plantillas en caché para dar efecto a las confirmaciones recurrentes.
  const templates = useSyncStore((s) => s.bundle?.recurring?.templates);
  return useMemo(() => {
    const byId = new Map((templates ?? []).map((t) => [t.id, t]));
    const all = ops.map((op) => parsePending(op, (id) => byId.get(id)));
    return {
      all,
      active: all.filter((p) => p.op.status !== 'por_revisar'),
      review: all.filter((p) => p.op.status === 'por_revisar'),
    };
  }, [ops, templates]);
}

// ¿Las pantallas deben leer la caché? Sin conexión confirmada y con paquete.
export function useOfflineData(): { offline: boolean; bundle: SyncBundleResponse | null; updatedAt: number | null } {
  const offline = useSyncStore((s) => s.connection === 'offline');
  const bundle = useSyncStore((s) => s.bundle);
  const fetched = useSyncStore((s) => s.bundleFetchedAt);
  const verified = useSyncStore((s) => s.bundleVerifiedAt);
  const updatedAt = fetched === null ? null : Math.max(fetched, verified ?? 0);
  return { offline, bundle: offline ? bundle : null, updatedAt };
}

export const useIsOffline = () => useSyncStore((s) => s.connection === 'offline');

// ── Usuario dueño de los pendientes y de la caché ──
let currentUserId: string | null = null;

export async function rememberUserId(id: string): Promise<void> {
  currentUserId = id;
  await SecureStore.setItemAsync(USER_ID_KEY, id);
}

// Respaldo: `sub` del refresh token guardado (primera apertura de 1.5.0 sin
// servidor, antes de que exista USER_ID_KEY).
async function loadUserId(): Promise<string | null> {
  currentUserId ??=
    useAuthStore.getState().user?.id ??
    (await SecureStore.getItemAsync(USER_ID_KEY)) ??
    subFromJwt(await SecureStore.getItemAsync(REFRESH_TOKEN_KEY));
  return currentUserId;
}

// ── Servidor ──
const base = () => useServerStore.getState().serverUrl ?? '';

function setConnection(connection: Connection) {
  if (useSyncStore.getState().connection !== connection) useSyncStore.setState({ connection });
}

export async function checkServer(): Promise<boolean> {
  if (!base()) return false;
  const url = base();
  try {
    const res = await axios.get<unknown>(`${url}/api/health`, { timeout: HEALTH_TIMEOUT_MS });
    setConnection('online');
    // Fase 10a-1.1: entorno reportado por el servidor (franja y Ajustes).
    void useServerStore.getState().rememberEnvironment(url, parseEnvironment(res.data));
    return true;
  } catch {
    setConnection('offline');
    useServerStore.getState().markEnvironmentStale();
    return false;
  }
}

onNetworkFailure(() => setConnection('offline'));

// ── Transporte del motor: sin el interceptor de 401 (el motor renueva solo) ──
const syncClient = axios.create({ timeout: 15_000, headers: { 'Content-Type': 'application/json' } });
syncClient.interceptors.request.use((config) => {
  config.baseURL = base();
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

async function send(op: PendingOp): Promise<SendResult> {
  try {
    const res = await syncClient.request({
      method: op.method,
      url: op.endpoint,
      data: JSON.parse(op.body) as unknown,
      headers: { 'Idempotency-Key': op.id },
    });
    return { kind: 'ok', status: res.status };
  } catch (e) {
    if (axios.isAxiosError(e) && e.response) {
      const data = (e.response.data ?? {}) as { code?: unknown; message?: unknown };
      return {
        kind: 'http',
        status: e.response.status,
        code: typeof data.code === 'string' ? data.code : undefined,
        message: messageText(data.message),
      };
    }
    setConnection('offline');
    return { kind: 'network', message: e instanceof Error ? e.message : String(e) };
  }
}

let engine: SyncEngine | null = null;
async function getEngine(): Promise<SyncEngine> {
  if (engine) return engine;
  const db = await getAppDb();
  engine = createSyncEngine({
    db,
    send,
    refresh: refreshSession,
    userId: () => currentUserId,
    now: () => Date.now(),
    onSessionLost: () => useAuthStore.getState().clearAuth(),
  });
  return engine;
}

export async function refreshCounts(): Promise<void> {
  const userId = await loadUserId();
  if (!userId) return useSyncStore.setState({ pending: 0, review: 0, pendingOps: [] });
  const db = await getAppDb();
  const c = await counts(db, userId);
  useSyncStore.setState({ pending: c.pendiente, review: c.por_revisar, pendingOps: await listForUser(db, userId) });
}

// Conteo fresco (no el del store) para decidir el cierre de sesión.
export async function currentCounts(): Promise<{ pendiente: number; por_revisar: number }> {
  const userId = await loadUserId();
  if (!userId) return { pendiente: 0, por_revisar: 0 };
  return counts(await getAppDb(), userId);
}

// ── Caché del paquete ──
export async function loadCachedBundle(): Promise<void> {
  const userId = await loadUserId();
  if (!userId) return;
  const row = await getCachedBundle(await getAppDb(), userId);
  if (!row) return useSyncStore.setState({ bundle: null, bundleFetchedAt: null });
  try {
    useSyncStore.setState({ bundle: JSON.parse(row.body) as SyncBundleResponse, bundleFetchedAt: Date.parse(row.fetched_at) });
  } catch {
    useSyncStore.setState({ bundle: null, bundleFetchedAt: null });
  }
}

let etag: string | null = null;
let lastBundleCheck = 0;

export async function refreshBundle(opts: { force?: boolean } = {}): Promise<void> {
  const userId = await loadUserId();
  if (!userId) return;
  if (!opts.force && Date.now() - lastBundleCheck < BUNDLE_MIN_INTERVAL_MS) return;
  lastBundleCheck = Date.now();
  const db = await getAppDb();
  etag ??= (await getCachedBundle(db, userId))?.etag ?? null;
  const res = await apiClient.get<SyncBundleResponse>('/api/sync/bundle', {
    headers: { 'X-Background': '1', ...(etag && useSyncStore.getState().bundle ? { 'If-None-Match': etag } : {}) },
    validateStatus: (s) => s === 200 || s === 304,
  });
  if (res.status === 304) {
    useSyncStore.setState({ bundleVerifiedAt: Date.now() }); // nada se reescribe
    return;
  }
  const fetchedAt = new Date().toISOString();
  etag = (res.headers['etag'] as string | undefined) ?? null;
  await putCachedBundle(db, { user_id: userId, etag, body: JSON.stringify(res.data), fetched_at: fetchedAt });
  useSyncStore.setState({ bundle: res.data, bundleFetchedAt: Date.parse(fetchedAt), bundleVerifiedAt: null });
}

// Al cerrar sesión (Fase 6-2): se borra la caché. Los pendientes NO (6-3 bloqueará
// el cierre de sesión mientras existan).
export async function clearOfflineCache(): Promise<void> {
  etag = null;
  lastBundleCheck = 0;
  currentUserId = null;
  useSyncStore.setState({ bundle: null, bundleFetchedAt: null, bundleVerifiedAt: null });
  await clearCache(await getAppDb());
}

// ── Sincronización ──
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let active = true; // app en primer plano

export function setAppActive(value: boolean): void {
  active = value;
  if (!value && retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

// Corrida completa: servidor → pendientes → paquete. `force` (botón, al abrir)
// ignora la espera de reintento y el intervalo mínimo del paquete.
export async function syncNow(opts: { force?: boolean } = {}): Promise<void> {
  if (retryTimer && !opts.force) return; // hay un reintento programado
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (!(await loadUserId()) || !useAuthStore.getState().isAuthenticated) return;
  if (!(await checkServer())) return;
  useSyncStore.setState({ syncing: true });
  try {
    const r = await (await getEngine()).run();
    useSyncStore.setState({ lastSyncAt: Date.now(), lastError: r.lastError?.message ?? null });
    if (r.stopped === 'retryable') {
      failures++;
      if (active) retryTimer = setTimeout(() => {
        retryTimer = null;
        void syncNow();
      }, retryDelayMs(failures));
    } else {
      failures = 0;
    }
    if (r.sent > 0) {
      await refreshBundle({ force: true }).catch(() => {});
      void invalidateDataQueries(); // Fase 8b-1: refresco centralizado
    } else {
      await refreshBundle({ force: opts.force }).catch(() => {});
    }
    // Fix C1: errores de la app guardados (también los ocurridos sin conexión).
    await sendClientErrors();
  } catch (e) {
    console.warn('[sync] corrida fallida:', e instanceof Error ? e.message : e);
  } finally {
    await refreshCounts().catch(() => {});
    useSyncStore.setState({ syncing: false });
  }
}

// Fase 8b-1: afterOperation() renueva el paquete (en línea) tras cada operación.
setBundleRefresher(async () => {
  if (useSyncStore.getState().connection !== 'offline') await refreshBundle({ force: true });
});

export async function initOffline(): Promise<void> {
  await getAppDb();
  await loadUserId();
  await loadCachedBundle().catch(() => {});
  await refreshCounts().catch(() => {});
}

// ── Registros encolables (compra, gasto/depósito; pago y traspaso en la 6-3) ──
export interface Registration {
  type: PendingType;
  endpoint: string;
  body: unknown;
}

export const newIdempotencyKey = (): string => Crypto.randomUUID();

export async function enqueueRegistration(id: string, r: Registration): Promise<void> {
  const userId = await loadUserId();
  if (!userId) throw new Error('Sin usuario: inicia sesión de nuevo');
  await insertPending(await getAppDb(), {
    id,
    userId,
    type: r.type,
    method: 'POST',
    endpoint: r.endpoint,
    body: r.body,
    createdAt: new Date().toISOString(),
  });
  await refreshCounts();
  if (useSyncStore.getState().connection === 'online') void syncNow({ force: true });
}

// En línea: POST con Idempotency-Key = `id`. Si la petición se queda SIN
// respuesta (red o tiempo agotado) se encola con la MISMA clave: no se pierde y,
// si el servidor sí lo registró, el reenvío no lo duplica. Un rechazo del
// servidor (4xx/5xx con respuesta) se lanza como siempre (el formulario lo
// muestra; el usuario corrige y reintenta).
export async function submitRegistration<T>(id: string, r: Registration): Promise<{ queued: false; data: T } | { queued: true }> {
  try {
    const res = await apiClient.post<T>(r.endpoint, r.body, { headers: { 'Idempotency-Key': id } });
    return { queued: false, data: res.data };
  } catch (e) {
    if (axios.isAxiosError(e) && !e.response) {
      await enqueueRegistration(id, r);
      return { queued: true };
    }
    throw e;
  }
}

// ── Fase 6-3: edición, reenvío y descarte de pendientes ──

// Corregir y reenviar / reintentar sin cambios / editar un pendiente sin
// enviar: SIEMPRE con Idempotency-Key nueva y al final de la cola.
export async function replaceRegistration(oldId: string, r: Replacement): Promise<string> {
  const newId = newIdempotencyKey();
  await replacePending(await getAppDb(), oldId, newId, r, new Date().toISOString());
  await refreshCounts();
  if (useSyncStore.getState().connection !== 'offline') void syncNow({ force: true });
  return newId;
}

// Descarte explícito (con confirmación en la pantalla).
export async function discardRegistration(id: string): Promise<void> {
  await discardPending(await getAppDb(), id);
  await refreshCounts();
}
