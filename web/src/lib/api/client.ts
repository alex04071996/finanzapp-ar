import type { ApiErrorCode, RefreshResponse } from '@finanzapp/contracts';
import { ApiRequestError, ReauthCancelledError, SessionExpiredError } from './errors';

// ─────────────────────────────────────────────────────────────────────────
// Cliente HTTP de la web (Fase 3a). Reglas de sesión segura:
//  - Access token SOLO en memoria (esta variable). Nunca localStorage ni
//    sessionStorage. Al recargar la página se obtiene uno nuevo con
//    POST /api/auth/refresh (la cookie HttpOnly del refresh viaja sola).
//  - 401 → UNA renovación en vuelo; las demás peticiones la esperan y se
//    reintentan. Si falla → sesión limpia (onSessionExpired).
//    Excepción: 401 con code INVALID_PASSWORD (POST /auth/reauth) NO renueva.
//  - 403 REAUTH_REQUIRED → se pide la contraseña (un solo modal compartido por
//    todas las peticiones bloqueadas) y se REINTENTA la petición original.
//    Cancelar → ReauthCancelledError.
//  - Peticiones automáticas: cabecera X-Background: 1 (no cuentan como
//    actividad del usuario en el servidor).
// Mismo origen (proxy /api en dev, nginx en prod) → sin CORS; credentials
// 'same-origin' basta para la cookie.
// ─────────────────────────────────────────────────────────────────────────

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  // Petición automática (refetch en segundo plano): X-Background: 1.
  background?: boolean;
  // false → no adjunta token ni intenta renovar ante 401 (login).
  auth?: boolean;
  signal?: AbortSignal;
}

interface ClientHooks {
  onSessionExpired: () => void;
  // Abre el modal de confirmación; resuelve true (confirmada) o false (cancelada).
  requestReauth: () => Promise<boolean>;
}

const REFRESH_PATH = '/api/auth/refresh';

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let reauthInFlight: Promise<boolean> | null = null;
let hooks: ClientHooks = {
  onSessionExpired: () => {},
  requestReauth: () => Promise.resolve(false),
};

export function configureClient(next: ClientHooks): void {
  hooks = next;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function hasAccessToken(): boolean {
  return accessToken !== null;
}

function errorCode(body: unknown): ApiErrorCode | undefined {
  if (body && typeof body === 'object' && 'code' in body) {
    const code = (body as { code: unknown }).code;
    if (code === 'REAUTH_REQUIRED' || code === 'INVALID_PASSWORD' || code === 'EXPORT_TOO_LARGE') return code;
  }
  return undefined;
}

function errorText(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message;
    if (typeof m === 'string') return m;
    if (Array.isArray(m) && m.every((x) => typeof x === 'string')) return m.join('. ');
  }
  return `Error ${status}`;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function send(path: string, opts: RequestOptions, accept = 'application/json'): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (opts.background) headers['X-Background'] = '1';
  return fetch(path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: 'same-origin',
    signal: opts.signal,
  });
}

// Renueva el access token con la cookie HttpOnly. Una sola en vuelo: las
// llamadas concurrentes comparten la misma promesa.
export function refreshAccessToken(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(REFRESH_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
        credentials: 'same-origin',
      });
      if (!res.ok) return false;
      const data = (await res.json()) as RefreshResponse;
      accessToken = data.access_token;
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function requestReauthOnce(): Promise<boolean> {
  reauthInFlight ??= hooks.requestReauth().finally(() => {
    reauthInFlight = null;
  });
  return reauthInFlight;
}

function expireSession(): never {
  accessToken = null;
  hooks.onSessionExpired();
  throw new SessionExpiredError();
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  return run<T>(path, opts, false);
}

// Descarga de un archivo (Fase 3c-1: exportación a Excel). GET autenticado con
// el mismo manejo de 401 (una renovación y un reintento); los GET nunca piden
// confirmación de contraseña. Devuelve el blob y el nombre de Content-Disposition.
export async function apiDownload(
  path: string,
  fallbackName: string,
  opts: Pick<RequestOptions, 'signal'> = {},
): Promise<{ blob: Blob; filename: string }> {
  const accept = 'application/octet-stream, application/json';
  let res = await send(path, opts, accept);
  if (res.status === 401) {
    const renewed = await refreshAccessToken();
    if (!renewed) expireSession();
    res = await send(path, opts, accept);
    if (res.status === 401) expireSession();
  }
  if (!res.ok) {
    const body = await readBody(res);
    throw new ApiRequestError(res.status, errorText(body, res.status), errorCode(body));
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return { blob: await res.blob(), filename: match?.[1] ?? fallbackName };
}

// Guarda un blob como archivo en el navegador (enlace temporal).
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function run<T>(path: string, opts: RequestOptions, reauthRetried: boolean): Promise<T> {
  let res = await send(path, opts);
  let body = await readBody(res);

  // ── 401: token caducado → una renovación compartida y un reintento ──
  if (res.status === 401 && opts.auth !== false && errorCode(body) !== 'INVALID_PASSWORD') {
    const renewed = await refreshAccessToken();
    if (!renewed) expireSession();
    res = await send(path, opts);
    body = await readBody(res);
    if (res.status === 401 && errorCode(body) !== 'INVALID_PASSWORD') expireSession();
  }

  // ── 403 REAUTH_REQUIRED: confirmar contraseña y reintentar la original ──
  if (res.status === 403 && errorCode(body) === 'REAUTH_REQUIRED' && !reauthRetried) {
    const confirmed = await requestReauthOnce();
    if (!confirmed) throw new ReauthCancelledError();
    return run<T>(path, opts, true);
  }

  if (!res.ok) {
    throw new ApiRequestError(res.status, errorText(body, res.status), errorCode(body));
  }
  return body as T;
}
