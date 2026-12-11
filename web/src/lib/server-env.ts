import type { AppEnvironment, HealthResponse } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1.1 — entorno del servidor TAL COMO LO REPORTA /api/health (APP_ENV),
// nunca deducido de la URL ni del build. Lo usan la franja DESARROLLO y la fila
// "Servidor" de Ajustes. Sin conexión: el último valor conocido (localStorage,
// por URL; solo conveniencia de este navegador). API anterior a v1.19.1 (sin
// `environment`) o valor desconocido → null = "desconocido".
// ─────────────────────────────────────────────────────────────────────────

export const ENVIRONMENT_LABELS: Record<AppEnvironment, string> = { prod: 'PRODUCCIÓN', dev: 'DESARROLLO' };
export const UNKNOWN_ENVIRONMENT = 'Desconocido';

export function parseEnvironment(body: unknown): AppEnvironment | null {
  const env = (body as Partial<HealthResponse> | null)?.environment as unknown;
  return env === 'prod' || env === 'dev' ? env : null;
}

const LAST_KNOWN_KEY = 'finanzapp.server-env';
interface LastKnown {
  url: string;
  environment: AppEnvironment | null;
}

export function readLastKnown(url: string): LastKnown | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KNOWN_KEY) ?? 'null') as Partial<LastKnown> | null;
    if (!v || v.url !== url) return null;
    return { url, environment: parseEnvironment(v) };
  } catch {
    return null;
  }
}

export function writeLastKnown(url: string, environment: AppEnvironment | null): void {
  try {
    localStorage.setItem(LAST_KNOWN_KEY, JSON.stringify({ url, environment } satisfies LastKnown));
  } catch {
    /* almacenamiento bloqueado: solo se pierde el "último conocido" */
  }
}

export const serverUrl = (): string => window.location.origin;

// server = respuesta de ahora; last-known = sin respuesta (aún o sin conexión) y
// hay un valor guardado; checking / offline = sin respuesta ni valor guardado.
export type EnvironmentSource = 'server' | 'last-known' | 'checking' | 'offline';

export interface ServerInfo {
  url: string;
  environment: AppEnvironment | null;
  source: EnvironmentSource;
  offline: boolean;
}

export function resolveServerInfo(
  url: string,
  q: { data?: HealthResponse; isError: boolean },
  lastKnown: LastKnown | null,
): ServerInfo {
  // Un refetch que falla conserva `data` viejo en TanStack: con error manda el
  // último conocido (marcado), nunca la respuesta anterior como si fuera de ahora.
  if (q.data && !q.isError) return { url, environment: parseEnvironment(q.data), source: 'server', offline: false };
  if (lastKnown) return { url, environment: lastKnown.environment, source: 'last-known', offline: q.isError };
  return { url, environment: null, source: q.isError ? 'offline' : 'checking', offline: q.isError };
}

export function environmentText(info: ServerInfo): string {
  if (info.source === 'checking') return 'Comprobando…';
  return info.environment ? ENVIRONMENT_LABELS[info.environment] : UNKNOWN_ENVIRONMENT;
}
