import { describe, expect, it } from 'vitest';
import type { ClientErrorsRequest } from '@finanzapp/contracts';
import {
  CLIENT_ERRORS_MAX_LOCAL,
  TEST_ERROR_NAME,
  buildClientError,
  flushClientErrors,
  insertClientError,
  listClientErrors,
  scrubText,
} from '../clientErrors';
import { migrateOfflineSchema, OFFLINE_SCHEMA_VERSION } from '../schema';
import { nodeSqlDb } from './nodeSqlDb';

// Fix C1 — errores de la app en la base local: limpieza del texto, tope de 50,
// envío por lotes (idempotente por client_id) y migración v1 → v2.

const env = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, now: new Date(Date.UTC(2026, 10, 26, 16, 0, i)), appVersion: '1.8.1' });
const ctx = { screen: '(app)/credit/[cardId]', fatal: false, source: 'boundary' as const };

async function freshDb() {
  const db = nodeSqlDb();
  await migrateOfflineSchema(db);
  return db;
}

describe('limpieza del texto (sin datos financieros ni tokens)', () => {
  it('montos, números largos, JWT, Bearer, correos y campos sensibles', () => {
    expect(scrubText('El monto no puede superar la deuda total ($12,345.67)')).toBe('El monto no puede superar la deuda total ([monto])');
    expect(scrubText('saldo 432.10 y 1,000 pesos')).toBe('saldo [monto] y [monto] pesos');
    expect(scrubText('cuenta 4152313412345678')).toBe('cuenta [número]');
    expect(scrubText('Authorization: Bearer abc.def-ghi')).toBe('Authorization: Bearer [token]');
    expect(scrubText('t=eyJhbGciOi.eyJzdWIiOiIx.sig_x')).toBe('t=[token]');
    expect(scrubText('{"refresh_token":"r1","password": "p"}')).toBe('{"refresh_token":"[oculto]","password": "[oculto]"}');
    expect(scrubText('de ana@example.com')).toBe('de [correo]');
    // En trazas se conservan las posiciones del bundle.
    expect(scrubText('CardDetailScreen@1:1505746', { numbers: false })).toBe('CardDetailScreen@1:1505746');
  });

  it('arma el registro: mensaje limpio y recortado, traza conservada, error de prueba → origen "test"', () => {
    const e = new Error('Rendered more hooks than during the previous render.');
    e.stack = 'Error: Rendered more hooks\n    at CardDetailScreen@1:1505746';
    const r = buildClientError(e, { ...ctx, componentStack: '\n    at CardDetailScreen' }, env(1));
    expect(r).toEqual({
      client_id: env(1).id, occurred_at: '2026-11-26T16:00:01.000Z', message: 'Rendered more hooks than during the previous render.',
      stack: e.stack, component_stack: '\n    at CardDetailScreen', screen: '(app)/credit/[cardId]', app_version: '1.8.1',
      platform: 'android', fatal: false, source: 'boundary',
    });
    expect(buildClientError(new TypeError('x'.repeat(900)), ctx, env(2)).message).toHaveLength(500);
    expect(buildClientError('texto suelto $5.00', ctx, env(3)).message).toBe('texto suelto [monto]');
    const t = new Error('Error de prueba provocado desde Ajustes');
    t.name = TEST_ERROR_NAME;
    expect(buildClientError(t, ctx, env(4))).toMatchObject({ source: 'test', message: `${TEST_ERROR_NAME}: Error de prueba provocado desde Ajustes` });
  });
});

describe('base local y envío', () => {
  it('guarda hasta 50 (se descartan los más viejos)', async () => {
    const db = await freshDb();
    for (let i = 0; i < CLIENT_ERRORS_MAX_LOCAL + 5; i++) await insertClientError(db, buildClientError(new Error(`e${i}`), ctx, env(i)));
    const all = await listClientErrors(db, 100);
    expect(all).toHaveLength(CLIENT_ERRORS_MAX_LOCAL);
    expect(all[0]!.message).toBe('e5');
    expect(all.at(-1)!.message).toBe(`e${CLIENT_ERRORS_MAX_LOCAL + 4}`);
  });

  it('envía en lotes de 10, borra lo aceptado y se detiene ante un fallo (servidor viejo, sin red)', async () => {
    const db = await freshDb();
    for (let i = 0; i < 23; i++) await insertClientError(db, buildClientError(new Error(`e${i}`), ctx, env(i)));
    const bodies: ClientErrorsRequest[] = [];
    let calls = 0;
    const r = await flushClientErrors(db, async (b) => {
      calls++;
      if (calls === 3) throw new Error('404');
      bodies.push(b);
    });
    expect(r).toEqual({ sent: 20, failed: true });
    expect(bodies.map((b) => b.errors.length)).toEqual([10, 10]);
    expect(bodies[0]!.errors[0]).toMatchObject({ message: 'e0', platform: 'android', fatal: false });
    expect((await listClientErrors(db)).map((e) => e.message)).toEqual(['e20', 'e21', 'e22']);
    expect(await flushClientErrors(db, async () => {})).toEqual({ sent: 3, failed: false });
    expect(await listClientErrors(db)).toEqual([]);
  });

  it('migración v1 → v2: crea client_errors sin tocar los pendientes', async () => {
    const db = nodeSqlDb();
    await migrateOfflineSchema(db);
    db.raw.exec('DROP TABLE client_errors; PRAGMA user_version = 1;');
    db.raw.prepare(`INSERT INTO sync_pending (id, type, method, endpoint, body, created_at) VALUES ('p1', 'debit_expense', 'POST', '/api/debit/transactions', '{}', '2026-11-26')`).run();
    expect(await migrateOfflineSchema(db)).toEqual({ from: 1, to: OFFLINE_SCHEMA_VERSION, migratedLegacy: 0 });
    expect(db.raw.prepare('SELECT id FROM sync_pending').all()).toEqual([{ id: 'p1' }]);
    await insertClientError(db, buildClientError(new Error('ok'), ctx, env(1)));
    expect(await listClientErrors(db)).toHaveLength(1);
  });
});
