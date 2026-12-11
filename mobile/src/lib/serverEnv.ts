import type { AppEnvironment, HealthResponse } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1.1 — entorno del servidor TAL COMO LO REPORTA /api/health (APP_ENV),
// nunca deducido de la URL ni del build. Lo usan la franja DESARROLLO y la fila
// "Servidor" de Ajustes. API anterior a v1.19.1 (sin `environment`) o valor
// desconocido → null = "Desconocido". Misma regla que la web (lib/server-env.ts).
// ─────────────────────────────────────────────────────────────────────────

export const ENVIRONMENT_LABELS: Record<AppEnvironment, string> = { prod: 'PRODUCCIÓN', dev: 'DESARROLLO' };
export const UNKNOWN_ENVIRONMENT = 'Desconocido';

export function parseEnvironment(body: unknown): AppEnvironment | null {
  const env = (body as Partial<HealthResponse> | null)?.environment as unknown;
  return env === 'prod' || env === 'dev' ? env : null;
}

export interface ServerEnvView {
  environment: AppEnvironment | null;
  // true = respuesta de esta sesión de la app (última comprobación en línea).
  live: boolean;
  // hay un valor guardado de este servidor (aunque sea "desconocido").
  known: boolean;
  offline: boolean;
}

export function serverEnvText(v: ServerEnvView): { label: string; note: string | null } {
  const label = v.environment ? ENVIRONMENT_LABELS[v.environment] : UNKNOWN_ENVIRONMENT;
  if (v.live) return { label, note: null };
  if (v.known) return { label, note: v.offline ? 'Último valor conocido · sin conexión' : 'Último valor conocido' };
  return { label, note: v.offline ? 'Sin conexión' : 'Comprobando…' };
}
