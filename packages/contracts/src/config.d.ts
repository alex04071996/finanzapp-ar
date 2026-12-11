// ───────────────────────── Instancia / Health (v1.2) ─────────────────────────

// Minutos de inactividad tras los que una sesión WEB debe confirmar la
// contraseña para guardar cambios (Fase 3a). 0 = desactivado. Por usuario.
export type ReauthTimeoutMinutes = 0 | 15 | 30 | 60;

// GET /api/config y respuesta de PATCH /api/config. Mezcla config de instancia
// (timezone/currency/locale) con preferencias del usuario autenticado.
export interface InstanceConfig {
  timezone: string;
  currency: string;
  locale: string;
  password_is_default: boolean;
  reauth_timeout_minutes: ReauthTimeoutMinutes;
}

// Fase 10a-1.1: entorno del servidor (APP_ENV). Una API anterior a v1.19.1 no lo
// envía: los clientes lo leen con cuidado (ausente o desconocido → "desconocido").
export type AppEnvironment = 'prod' | 'dev';

export interface HealthResponse {
  status: string;
  version: string;
  environment: AppEnvironment;
}

// PATCH /api/config (400 si el body va vacío).
export interface UpdateConfigRequest {
  timezone?: string;
  currency?: string;
  locale?: string;
  reauth_timeout_minutes?: ReauthTimeoutMinutes;
}
