import type { PendingType, SqlDb } from './types';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — esquema offline en la base local (SQLCipher) con PRAGMA user_version.
// v1: sync_pending (motor nuevo) + sync_cache (paquete de sync). Migra la cola
// vieja (pending_operations) SIN perder elementos: copia, verifica los mismos ids
// y solo entonces borra la tabla vieja, todo en una transacción; si algo falla,
// ROLLBACK (la cola vieja queda intacta) y se reintenta en el próximo arranque.
// v2 (Fix C1): client_errors — últimos errores de JS de la app (sin datos
// financieros ni tokens), pendientes de enviar a POST /api/client-errors.
// ─────────────────────────────────────────────────────────────────────────

export const OFFLINE_SCHEMA_VERSION = 2;

const CREATE_V1 = `
CREATE TABLE IF NOT EXISTS sync_pending (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT,
  type TEXT NOT NULL,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','enviando','por_revisar')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  last_error_message TEXT,
  last_attempt_at TEXT
);
CREATE INDEX IF NOT EXISTS sync_pending_order ON sync_pending (status, created_at, id);
CREATE TABLE IF NOT EXISTS sync_cache (
  key TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  etag TEXT,
  body TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);`;

const CREATE_V2 = `
CREATE TABLE IF NOT EXISTS client_errors (
  id TEXT PRIMARY KEY NOT NULL,
  occurred_at TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  component_stack TEXT,
  screen TEXT,
  app_version TEXT NOT NULL,
  fatal INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS client_errors_order ON client_errors (occurred_at, id);`;

interface LegacyRow {
  id: string;
  method: string;
  endpoint: string;
  body: string | null;
  created_at: string;
}

// Tipo de un elemento de la cola vieja según su ruta y cuerpo.
export function inferType(method: string, endpoint: string, body: string | null): PendingType {
  if (method.toUpperCase() !== 'POST') return 'legacy';
  const path = endpoint.split('?')[0] ?? '';
  if (path === '/api/credit/transactions') return 'credit_purchase';
  if (path === '/api/debit/accounts/transfer') return 'transfer';
  if (/^\/api\/credit\/cards\/[^/]+\/payment$/.test(path)) return 'card_payment';
  if (path === '/api/debit/transactions') {
    try {
      return (JSON.parse(body ?? '{}') as { type?: string }).type === 'deposit' ? 'debit_deposit' : 'debit_expense';
    } catch {
      return 'legacy';
    }
  }
  return 'legacy';
}

async function tableExists(db: SqlDb, name: string): Promise<boolean> {
  const row = await db.getFirstAsync<{ n: number }>(
    "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
    name,
  );
  return (row?.n ?? 0) > 0;
}

export interface MigrationReport {
  from: number;
  to: number;
  migratedLegacy: number;
}

export async function migrateOfflineSchema(db: SqlDb): Promise<MigrationReport> {
  const from = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  if (from >= OFFLINE_SCHEMA_VERSION) return { from, to: from, migratedLegacy: 0 };

  let migratedLegacy = 0;
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    await db.execAsync(CREATE_V1);
    await db.execAsync(CREATE_V2);
    if (await tableExists(db, 'pending_operations')) {
      const old = await db.getAllAsync<LegacyRow>(
        'SELECT id, method, endpoint, body, created_at FROM pending_operations ORDER BY created_at, id',
      );
      for (const r of old) {
        // INSERT OR IGNORE: si un intento anterior ya copió algo (no debería: la
        // transacción lo deshace), no se duplica.
        await db.runAsync(
          `INSERT OR IGNORE INTO sync_pending (id, user_id, type, method, endpoint, body, created_at, status, attempts)
           VALUES (?, NULL, ?, ?, ?, ?, ?, 'pendiente', 0)`,
          r.id,
          inferType(r.method, r.endpoint, r.body),
          r.method.toUpperCase(),
          r.endpoint,
          r.body ?? 'null',
          r.created_at,
        );
      }
      // Verificación: TODOS los ids viejos están en la tabla nueva.
      const copied = await db.getFirstAsync<{ n: number }>(
        'SELECT count(*) AS n FROM sync_pending WHERE id IN (SELECT id FROM pending_operations)',
      );
      if ((copied?.n ?? -1) !== old.length) {
        throw new Error(`migración incompleta de la cola (${copied?.n ?? 0} de ${old.length})`);
      }
      await db.execAsync('DROP TABLE pending_operations');
      migratedLegacy = old.length;
    }
    await db.execAsync(`PRAGMA user_version = ${OFFLINE_SCHEMA_VERSION}`);
    await db.execAsync('COMMIT');
  } catch (e) {
    await db.execAsync('ROLLBACK').catch(() => {});
    throw e;
  }
  return { from, to: OFFLINE_SCHEMA_VERSION, migratedLegacy };
}
