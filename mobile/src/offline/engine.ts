import {
  adoptLegacy,
  listSendable,
  markIdle,
  markRetry,
  markReview,
  markSending,
  markSent,
  resetSending,
} from './repo';
import type { PendingOp, SqlDb } from './types';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — motor de sincronización (reemplaza la cola vieja). Puro: el
// transporte, la renovación de sesión, el usuario y el reloj se inyectan (en la
// app: axios + refreshSession; en las pruebas: un servidor simulado).
//
// Una corrida (con candado: una a la vez) envía los pendientes del usuario en
// orden de creación, cada uno con su id como Idempotency-Key:
//   > 25 días            → por_revisar (STALE_PENDING) sin enviarse
//   2xx                  → se elimina
//   red / 5xx / 408 / 429 / 409 IDEMPOTENCY_IN_PROGRESS
//                        → sigue pendiente (+1 intento) y la corrida SE DETIENE
//                          (respeta el orden; reintento espaciado: retryDelayMs)
//   401                  → renovar y reintentar UNA vez; si no se puede renovar,
//                          se detiene conservando todo
//   otro 4xx             → por_revisar con code + message; la corrida SIGUE con
//                          los demás (nada se descarta solo)
// ─────────────────────────────────────────────────────────────────────────

export const STALE_AFTER_MS = 25 * 24 * 60 * 60 * 1000;
export const STALE_MESSAGE =
  'Lleva más de 25 días sin enviarse. Revísalo antes de reenviarlo: el servidor ya no puede garantizar que no se duplique.';

export type SendResult =
  | { kind: 'ok'; status: number }
  | { kind: 'http'; status: number; code?: string; message?: string }
  | { kind: 'network'; message: string };

export type RefreshOutcome = 'ok' | 'no_token' | 'unauthorized' | 'unreachable';

export interface EngineDeps {
  db: SqlDb;
  send(op: PendingOp): Promise<SendResult>;
  refresh(): Promise<RefreshOutcome>;
  userId(): string | null;
  now(): number;
  onSessionLost?(): void; // renovación rechazada (401): a login, sin borrar pendientes
}

export type StopReason = 'done' | 'retryable' | 'auth' | 'no_user';

export interface RunResult {
  stopped: StopReason;
  sent: number;
  review: number;
  // Detalle del último fallo transitorio (para el indicador / reintentos).
  lastError?: { code: string | null; message: string | null };
}

// Reintentos espaciados tras un fallo transitorio: 15 s, 30 s, 1, 2, 5 y 15 min (tope).
const RETRY_STEPS_MS = [15_000, 30_000, 60_000, 120_000, 300_000, 900_000];
export function retryDelayMs(consecutiveFailures: number): number {
  const i = Math.min(Math.max(consecutiveFailures, 1), RETRY_STEPS_MS.length) - 1;
  return RETRY_STEPS_MS[i]!;
}

export function messageText(m: unknown): string | undefined {
  if (typeof m === 'string') return m;
  if (Array.isArray(m) && m.every((x) => typeof x === 'string')) return m.join('. ');
  return undefined;
}

type Verdict = 'sent' | 'retry' | 'review' | 'auth';

function classify(r: SendResult): Verdict {
  if (r.kind === 'ok') return 'sent';
  if (r.kind === 'network') return 'retry';
  if (r.status === 401) return 'auth';
  if (r.status >= 500 || r.status === 408 || r.status === 429) return 'retry';
  if (r.status === 409 && r.code === 'IDEMPOTENCY_IN_PROGRESS') return 'retry';
  if (r.status >= 400) return 'review';
  return 'retry'; // 1xx/3xx inesperados: no se pierde nada
}

export function createSyncEngine(deps: EngineDeps) {
  let current: Promise<RunResult> | null = null;

  async function runOnce(): Promise<RunResult> {
    const userId = deps.userId();
    if (!userId) return { stopped: 'no_user', sent: 0, review: 0 };
    const { db } = deps;
    const iso = () => new Date(deps.now()).toISOString();
    await adoptLegacy(db, userId);
    await resetSending(db, userId);

    let sent = 0;
    let review = 0;
    for (const op of await listSendable(db, userId)) {
      if (deps.now() - Date.parse(op.created_at) > STALE_AFTER_MS) {
        await markReview(db, op.id, iso(), 'STALE_PENDING', STALE_MESSAGE);
        review++;
        continue;
      }
      await markSending(db, op.id, iso());
      let r = await deps.send(op);
      if (classify(r) === 'auth') {
        const outcome = await deps.refresh();
        if (outcome !== 'ok') {
          await markIdle(db, op.id);
          if (outcome === 'unauthorized' || outcome === 'no_token') deps.onSessionLost?.();
          return { stopped: 'auth', sent, review };
        }
        r = await deps.send(op);
      }
      const verdict = classify(r);
      if (verdict === 'sent') {
        await markSent(db, op.id);
        sent++;
      } else if (verdict === 'review') {
        const http = r as Extract<SendResult, { kind: 'http' }>;
        await markReview(
          db,
          op.id,
          iso(),
          http.code ?? 'UNKNOWN_REJECTION',
          http.message ?? `El servidor rechazó el registro (${http.status})`,
        );
        review++;
      } else {
        // retry o un segundo 401 tras renovar: transitorio, se conserva.
        const code = r.kind === 'http' ? (r.code ?? `HTTP_${r.status}`) : r.kind === 'network' ? 'NETWORK' : 'UNEXPECTED';
        const message = r.kind === 'http' ? (r.message ?? null) : r.kind === 'network' ? r.message : null;
        await markRetry(db, op.id, iso(), code, message);
        return { stopped: 'retryable', sent, review, lastError: { code, message } };
      }
    }
    return { stopped: 'done', sent, review };
  }

  return {
    // Candado: si ya hay una corrida, se devuelve esa misma promesa.
    run(): Promise<RunResult> {
      current ??= runOnce().finally(() => {
        current = null;
      });
      return current;
    },
    isRunning: () => current !== null,
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
