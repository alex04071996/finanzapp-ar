import { describe, expect, it } from 'vitest';
import { createSyncEngine } from '../engine';
import { counts, getPending } from '../repo';
import { inferType, migrateOfflineSchema, OFFLINE_SCHEMA_VERSION } from '../schema';
import type { SqlDb } from '../types';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

// Cola vieja tal como la creaba la app ≤ 1.4.0 (src/db/queue.ts).
function withLegacyQueue() {
  const db = nodeSqlDb();
  db.raw.exec(`CREATE TABLE pending_operations (
    id TEXT PRIMARY KEY, method TEXT NOT NULL, endpoint TEXT NOT NULL, body TEXT,
    created_at TEXT NOT NULL, retry_count INTEGER DEFAULT 0);`);
  const ins = db.raw.prepare('INSERT INTO pending_operations (id, method, endpoint, body, created_at, retry_count) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('11111111-1111-4111-8111-111111111111', 'POST', '/api/credit/transactions', '{"card_id":"c","amount":10}', '2026-11-20T10:00:00.000Z', 2);
  ins.run('22222222-2222-4222-8222-222222222222', 'POST', '/api/debit/transactions', '{"type":"deposit","amount":5}', '2026-11-20T11:00:00.000Z', 0);
  ins.run('33333333-3333-4333-8333-333333333333', 'POST', '/api/debit/transactions', '{"type":"expense","amount":7}', '2026-11-20T12:00:00.000Z', 1);
  return db;
}

describe('esquema offline y migración de la cola vieja (Fase 6-2)', () => {
  it('base nueva: crea las tablas y marca la versión; repetir es un no-op', async () => {
    const db = nodeSqlDb();
    expect(await migrateOfflineSchema(db)).toEqual({ from: 0, to: OFFLINE_SCHEMA_VERSION, migratedLegacy: 0 });
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: OFFLINE_SCHEMA_VERSION });
    expect(await migrateOfflineSchema(db)).toEqual({ from: OFFLINE_SCHEMA_VERSION, to: OFFLINE_SCHEMA_VERSION, migratedLegacy: 0 });
  });

  it('migra TODOS los elementos de la cola vieja con su id (= Idempotency-Key), tipo inferido y sin usuario', async () => {
    const db = withLegacyQueue();
    const r = await migrateOfflineSchema(db);
    expect(r.migratedLegacy).toBe(3);
    const rows = db.raw.prepare('SELECT id, user_id, type, method, endpoint, body, created_at, status, attempts FROM sync_pending ORDER BY created_at').all();
    expect(rows.map((x: object) => ({ ...x }))).toEqual([
      { id: '11111111-1111-4111-8111-111111111111', user_id: null, type: 'credit_purchase', method: 'POST', endpoint: '/api/credit/transactions', body: '{"card_id":"c","amount":10}', created_at: '2026-11-20T10:00:00.000Z', status: 'pendiente', attempts: 0 },
      { id: '22222222-2222-4222-8222-222222222222', user_id: null, type: 'debit_deposit', method: 'POST', endpoint: '/api/debit/transactions', body: '{"type":"deposit","amount":5}', created_at: '2026-11-20T11:00:00.000Z', status: 'pendiente', attempts: 0 },
      { id: '33333333-3333-4333-8333-333333333333', user_id: null, type: 'debit_expense', method: 'POST', endpoint: '/api/debit/transactions', body: '{"type":"expense","amount":7}', created_at: '2026-11-20T12:00:00.000Z', status: 'pendiente', attempts: 0 },
    ]);
    // La tabla vieja se borra SOLO tras verificar la copia.
    expect(db.raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'pending_operations'").get()).toEqual({ n: 0 });
  });

  it('si la migración falla, ROLLBACK: la cola vieja queda intacta y se reintenta después', async () => {
    const db = withLegacyQueue();
    const failing: SqlDb = {
      ...db,
      execAsync: async (sql: string) => {
        if (sql.startsWith('DROP TABLE pending_operations')) throw new Error('disco lleno');
        return db.execAsync(sql);
      },
    };
    await expect(migrateOfflineSchema(failing)).rejects.toThrow('disco lleno');
    expect(db.raw.prepare('SELECT count(*) AS n FROM pending_operations').get()).toEqual({ n: 3 });
    expect(db.raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'sync_pending'").get()).toEqual({ n: 0 });
    expect(db.raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 0 });
    // Reintento (próximo arranque): ahora sí.
    expect((await migrateOfflineSchema(db)).migratedLegacy).toBe(3);
  });

  it('lo migrado se envía con su id viejo como clave (adoptado por el usuario con sesión)', async () => {
    const db = withLegacyQueue();
    await migrateOfflineSchema(db);
    const server = new FakeServer();
    const engine = createSyncEngine({
      db,
      send: server.send,
      refresh: server.refresh,
      userId: () => 'u-1',
      now: () => Date.parse('2026-11-24T18:00:00Z'),
    });
    expect(await engine.run()).toMatchObject({ stopped: 'done', sent: 3 });
    expect(server.records.map((r) => r.key)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ]);
    expect(await counts(db, 'u-1')).toEqual({ pendiente: 0, por_revisar: 0 });
    expect(await getPending(db, '11111111-1111-4111-8111-111111111111')).toBeNull();
  });

  it('inferencia de tipo por ruta y cuerpo', () => {
    expect(inferType('POST', '/api/credit/cards/abc/payment', '{}')).toBe('card_payment');
    expect(inferType('POST', '/api/debit/accounts/transfer', '{}')).toBe('transfer');
    expect(inferType('PATCH', '/api/debit/transactions/1', '{}')).toBe('legacy');
    expect(inferType('POST', '/api/debit/transactions', 'no-json')).toBe('legacy');
  });
});
