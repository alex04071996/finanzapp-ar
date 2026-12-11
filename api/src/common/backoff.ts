import { HttpException } from '@nestjs/common';

// Fase 13-2 (N-1) — retraso progresivo (backoff exponencial, con tope), independiente del
// límite por IP (ThrottlerGuard: ver auth.controller.ts). Ese límite es un cupo COMPARTIDO por
// IP: una fuerza bruta distribuida en muchas IPs contra una sola cuenta (o, en /api/setup, el
// token de instalación) no lo toca. Esto exige una espera creciente por intento fallido contra
// ese mismo recurso — nunca un bloqueo permanente: tras esperar, siempre se puede reintentar.
export const BACKOFF_BASE_MS = 1_000; // 1er fallo: 2s de espera antes del siguiente intento
export const BACKOFF_MAX_MS = 5 * 60_000; // tope: 5 min, por más fallos que haya

export function backoffDelayMs(failedAttempts: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** failedAttempts, BACKOFF_MAX_MS);
}

// true si ya pasó la espera exigida por `failedAttempts` desde `lastFailedAt` (null/0 = sin espera).
export function backoffReady(failedAttempts: number, lastFailedAt: Date | null, now: Date = new Date()): boolean {
  if (failedAttempts <= 0 || !lastFailedAt) return true;
  return now.getTime() - lastFailedAt.getTime() >= backoffDelayMs(failedAttempts);
}

export function tooManyAttempts(message: string): HttpException {
  return new HttpException({ statusCode: 429, error: 'Too Many Requests', message }, 429);
}
