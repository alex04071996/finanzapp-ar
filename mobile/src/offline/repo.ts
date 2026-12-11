import type { PendingCounts, PendingOp, PendingType, SqlDb } from './types';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — acceso a sync_pending y sync_cache (SQL puro sobre SqlDb).
// ─────────────────────────────────────────────────────────────────────────

export interface NewPending {
  id: string; // UUID que viaja como Idempotency-Key
  userId: string;
  type: PendingType;
  method: 'POST';
  endpoint: string;
  body: unknown;
  createdAt: string;
}

export async function insertPending(db: SqlDb, p: NewPending): Promise<void> {
  await db.runAsync(
    `INSERT INTO sync_pending (id, user_id, type, method, endpoint, body, created_at, status, attempts)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente', 0)`,
    p.id,
    p.userId,
    p.type,
    p.method,
    p.endpoint,
    JSON.stringify(p.body),
    p.createdAt,
  );
}

// Heredados de la cola vieja (user_id NULL): pasan al usuario con sesión.
export async function adoptLegacy(db: SqlDb, userId: string): Promise<void> {
  await db.runAsync('UPDATE sync_pending SET user_id = ? WHERE user_id IS NULL', userId);
}

// Un envío interrumpido (la app murió con la petición en vuelo) vuelve a la cola;
// se reenvía con la misma clave → el servidor no lo duplica.
export async function resetSending(db: SqlDb, userId: string): Promise<void> {
  await db.runAsync("UPDATE sync_pending SET status = 'pendiente' WHERE status = 'enviando' AND user_id = ?", userId);
}

export function listSendable(db: SqlDb, userId: string): Promise<PendingOp[]> {
  return db.getAllAsync<PendingOp>(
    "SELECT * FROM sync_pending WHERE status = 'pendiente' AND user_id = ? ORDER BY created_at, id",
    userId,
  );
}

export function listByStatus(db: SqlDb, userId: string, status: PendingOp['status']): Promise<PendingOp[]> {
  return db.getAllAsync<PendingOp>(
    'SELECT * FROM sync_pending WHERE status = ? AND user_id = ? ORDER BY created_at, id',
    status,
    userId,
  );
}

export function getPending(db: SqlDb, id: string): Promise<PendingOp | null> {
  return db.getFirstAsync<PendingOp>('SELECT * FROM sync_pending WHERE id = ?', id);
}

export async function counts(db: SqlDb, userId: string): Promise<PendingCounts> {
  const rows = await db.getAllAsync<{ status: string; n: number }>(
    'SELECT status, count(*) AS n FROM sync_pending WHERE user_id = ? OR user_id IS NULL GROUP BY status',
    userId,
  );
  const n = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  return { pendiente: n('pendiente') + n('enviando'), por_revisar: n('por_revisar') };
}

export async function markSending(db: SqlDb, id: string, at: string): Promise<void> {
  await db.runAsync("UPDATE sync_pending SET status = 'enviando', last_attempt_at = ? WHERE id = ?", at, id);
}

export async function markSent(db: SqlDb, id: string): Promise<void> {
  await db.runAsync('DELETE FROM sync_pending WHERE id = ?', id);
}

// Fallo transitorio: sigue pendiente, con un intento más (sin tope: nunca se
// descarta solo).
export async function markRetry(db: SqlDb, id: string, at: string, code: string | null, message: string | null): Promise<void> {
  await db.runAsync(
    `UPDATE sync_pending SET status = 'pendiente', attempts = attempts + 1, last_attempt_at = ?,
       last_error_code = ?, last_error_message = ? WHERE id = ?`,
    at,
    code,
    message,
    id,
  );
}

// Vuelve a pendiente SIN contar un intento (p. ej. se detuvo por la sesión).
export async function markIdle(db: SqlDb, id: string): Promise<void> {
  await db.runAsync("UPDATE sync_pending SET status = 'pendiente' WHERE id = ?", id);
}

export async function markReview(db: SqlDb, id: string, at: string, code: string, message: string): Promise<void> {
  await db.runAsync(
    `UPDATE sync_pending SET status = 'por_revisar', attempts = attempts + 1, last_attempt_at = ?,
       last_error_code = ?, last_error_message = ? WHERE id = ?`,
    at,
    code,
    message,
    id,
  );
}

// ── Caché del paquete de sincronización ──
export const BUNDLE_KEY = 'bundle';

export interface CachedBundleRow {
  user_id: string;
  etag: string | null;
  body: string;
  fetched_at: string;
}

export function getCachedBundle(db: SqlDb, userId: string): Promise<CachedBundleRow | null> {
  return db.getFirstAsync<CachedBundleRow>(
    'SELECT user_id, etag, body, fetched_at FROM sync_cache WHERE key = ? AND user_id = ?',
    BUNDLE_KEY,
    userId,
  );
}

export async function putCachedBundle(db: SqlDb, row: CachedBundleRow): Promise<void> {
  await db.runAsync(
    `INSERT INTO sync_cache (key, user_id, etag, body, fetched_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET user_id = excluded.user_id, etag = excluded.etag, body = excluded.body,
       fetched_at = excluded.fetched_at`,
    BUNDLE_KEY,
    row.user_id,
    row.etag,
    row.body,
    row.fetched_at,
  );
}

export async function clearCache(db: SqlDb): Promise<void> {
  await db.runAsync('DELETE FROM sync_cache');
}

// ── Fase 6-3: pendientes visibles, edición local, reenvío y descarte ──

// Todos los del usuario (y heredados sin usuario), en orden de creación.
export function listForUser(db: SqlDb, userId: string): Promise<PendingOp[]> {
  return db.getAllAsync<PendingOp>(
    'SELECT * FROM sync_pending WHERE user_id = ? OR user_id IS NULL ORDER BY created_at, id',
    userId,
  );
}

// ¿Se puede editar? Solo si nunca salió del teléfono (pendiente sin intentos) o
// si el servidor lo rechazó (por_revisar). Un pendiente que ya se intentó enviar
// pudo registrarse (respuesta perdida): editarlo podría duplicarlo.
export function canEdit(op: Pick<PendingOp, 'status' | 'attempts'>): boolean {
  return op.status === 'por_revisar' || (op.status === 'pendiente' && op.attempts === 0);
}

export interface Replacement {
  type?: PendingType;
  endpoint?: string;
  body?: unknown; // sin cuerpo: reintento sin cambios
}

// Reenvío / edición (regla de la Fase 6-3): SIEMPRE con una Idempotency-Key
// NUEVA (la anterior pudo quedar registrada en el servidor con otra respuesta) y
// al final de la cola (created_at = ahora; así un STALE_PENDING no vuelve a
// saltar). Atómico: fila nueva + borrado de la vieja.
export async function replacePending(db: SqlDb, oldId: string, newId: string, r: Replacement, nowIso: string): Promise<void> {
  const old = await getPending(db, oldId);
  if (!old) throw new Error('El pendiente ya no existe');
  if (!canEdit(old)) throw new Error('Ya se intentó enviar: espera a que se sincronice o descártalo');
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    await db.runAsync(
      `INSERT INTO sync_pending (id, user_id, type, method, endpoint, body, created_at, status, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente', 0)`,
      newId,
      old.user_id,
      r.type ?? old.type,
      old.method,
      r.endpoint ?? old.endpoint,
      r.body === undefined ? old.body : JSON.stringify(r.body),
      nowIso,
    );
    await db.runAsync('DELETE FROM sync_pending WHERE id = ?', oldId);
    await db.execAsync('COMMIT');
  } catch (e) {
    await db.execAsync('ROLLBACK').catch(() => {});
    throw e;
  }
}

// Descarte explícito del usuario (nunca automático). `enviando` no se toca.
export async function discardPending(db: SqlDb, id: string): Promise<void> {
  await db.runAsync("DELETE FROM sync_pending WHERE id = ? AND status != 'enviando'", id);
}
