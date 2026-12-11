import { SetMetadata } from '@nestjs/common';
import type { CookieOptions } from 'express';

// ─────────────── Tokens y sesiones (Fase 3a) ───────────────

export const ACCESS_TTL = '24h';
export const ACCESS_TTL_SECONDS = 86400;
// Fase 4 — renovación DESLIZANTE: cada refresh (con rotación) renueva la vigencia
// desde ese momento. Móvil 30 días (abrir el APK al menos una vez al mes mantiene la
// sesión); web 7 días (además pide contraseña tras inactividad).
const DAY_MS = 24 * 60 * 60 * 1000;
export const REFRESH_TTL_DAYS: Record<'mobile' | 'web', number> = { mobile: 30, web: 7 };
export const refreshTtl = (deviceType: 'mobile' | 'web') => ({
  jwt: `${REFRESH_TTL_DAYS[deviceType]}d` as const, // Fase U-1: tipo `${number}d` (StringValue de @nestjs/jwt 11)
  ms: REFRESH_TTL_DAYS[deviceType] * DAY_MS,
});
// Tras rotar, el refresh token anterior se acepta este tiempo (respuesta perdida).
export const ROTATION_GRACE_MS = 2 * 60 * 1000;
// Cookie web: maxAge = vida de la sesión web.
const REFRESH_MS = REFRESH_TTL_DAYS.web * DAY_MS;

// Cookie del refresh token para sesiones WEB. HttpOnly + SameSite=Strict y
// path restringido a /api/auth: solo viaja a login/refresh/logout/reauth, nunca
// al resto del API. maxAge alineado con la vida de la sesión web (se renueva al rotar).
export const REFRESH_COOKIE = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/api/auth';

// Secure se activa en la Fase T (HTTPS) con COOKIE_SECURE=true. Mientras prod
// vaya por HTTP debe quedar en false: el navegador descarta una cookie Secure
// recibida por http:// (antes dependía de NODE_ENV y en prod se perdía).
export function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE === 'true',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_MS,
  };
}

// ─────────────── Confirmación de contraseña (Fase 3a) ───────────────

// Códigos de error propios (contrato: ApiErrorCode).
export const REAUTH_REQUIRED = 'REAUTH_REQUIRED';
export const INVALID_PASSWORD = 'INVALID_PASSWORD';

// Cabecera con la que el cliente marca las peticiones automáticas (refetch en
// segundo plano): NO cuentan como actividad del usuario.
export const BACKGROUND_HEADER = 'x-background';

export const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Escritura de last_activity_at: como máximo una por minuto por sesión.
export const ACTIVITY_WRITE_WINDOW_MS = 60_000;

// Fase 13-2 (M-1/L-5): sesión móvil sin actividad por este tiempo → se revoca
// (job de limpieza). Reduce la ventana de exposición de un refresh token
// robado de los 30 días de su vida máxima a 14 días de inactividad real.
export const MOBILE_INACTIVITY_DAYS = 14;
export const MOBILE_INACTIVITY_MS = MOBILE_INACTIVITY_DAYS * DAY_MS;

// Fase 13-2 (N-1): a los 5 fallos consecutivos contra la cuenta se avisa una vez (no uno por
// cada fallo posterior; se vuelve a avisar solo si vuelve a acumular 5 tras un login correcto).
export const LOGIN_FAILURE_ALERT_THRESHOLD = 5;

// Rutas autenticadas exentas del bloqueo por reauth_required (logout y la
// propia confirmación). login/refresh son públicas y ni pasan por el guard.
export const SKIP_REAUTH_KEY = 'skipReauth';
export const SkipReauth = () => SetMetadata(SKIP_REAUTH_KEY, true);
