import { beforeEach, describe, expect, it } from 'vitest';
import { routeForTarget } from '@/lib/notificationTargets';
import { getNotificationRoute } from '@/lib/notifications';
import { createSyncEngine } from '../engine';
import { accountDeltaCents, parsePending } from '../pendingEffects';
import { TYPE_LABEL } from '../reasons';
import { getPending, insertPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp, SqlDb } from '../types';
import { confirmDividendEndpoint, dividendKeyOf, skipDividendEndpoint } from '../dividendKey';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

// Fase 10b-1 — dividendos esperados desde el teléfono: confirmar con el neto real u
// omitir, también sin conexión (cola con Idempotency-Key). Una confirmación cuyo
// envío se repite (respuesta perdida) llega al servidor con la MISMA clave: un solo
// abono. Ya resuelta en la web → 409 ALREADY_CONFIRMED → por revisar (se descarta).

const A = '11111111-1111-4111-8111-111111111111';
const I = '33333333-3333-4333-8333-333333333333';
const KEY = `${A}:${I}:2026-11`;
const op = (type: PendingOp['type'], endpoint: string, body: object): PendingOp => ({
  id: 'k1', user_id: 'u', type, method: 'POST', endpoint, body: JSON.stringify(body),
  created_at: '2026-11-30T15:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
});

describe('dividendos esperados en la cola', () => {
  it('clave, etiqueta y sin efecto en saldos de débito (va al efectivo de la casa de bolsa)', () => {
    const c = op('dividend_confirm', confirmDividendEndpoint(A), { instrument_id: I, month: '2026-11', net: 33.75, date: '2026-11-15' });
    expect(dividendKeyOf(c)).toBe(KEY);
    expect(dividendKeyOf(op('dividend_skip', skipDividendEndpoint(A), { instrument_id: I, month: '2026-11' }))).toBe(KEY);
    expect(dividendKeyOf(op('debit_expense', '/api/debit/transactions', {}))).toBeNull();
    const p = parsePending(c);
    expect([p.effect, p.amountCents, p.date, p.description]).toEqual(['legacy', 3375, '2026-11-15', 'Dividendo']);
    expect(accountDeltaCents([p], 'cualquiera')).toBe(0);
    expect([TYPE_LABEL.dividend_confirm, TYPE_LABEL.dividend_skip]).toEqual(['Dividendo confirmado', 'Dividendo omitido']);
  });

  it('avisos: el local y la alerta abren la confirmación del dividendo', () => {
    expect(routeForTarget({ screen: 'dividend', id: KEY, date: '2026-11-15' })).toBe(`/recurring/dividend?key=${encodeURIComponent(KEY)}`);
    expect(getNotificationRoute('dividend_due', KEY, 'broker_dividend')).toBe(`/recurring/dividend?key=${encodeURIComponent(KEY)}`);
  });
});

describe('cola: confirmación sin conexión repetida = un solo abono', () => {
  let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
  beforeEach(async () => {
    db = nodeSqlDb();
    await migrateOfflineSchema(db);
  });

  it('respuesta perdida → reintento con la misma Idempotency-Key → un solo registro en el servidor', async () => {
    await insertPending(db, { id: 'k1', userId: 'u', type: 'dividend_confirm', method: 'POST', endpoint: confirmDividendEndpoint(A), body: { instrument_id: I, month: '2026-11', net: 33.75 }, createdAt: '2026-11-30T15:00:00.000Z' });
    const server = new FakeServer();
    server.script = ['lost', 'ok'];
    let now = Date.parse('2026-11-30T16:00:00.000Z');
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => now });
    await engine.run();
    expect(await getPending(db, 'k1')).toMatchObject({ status: 'pendiente' });
    now += 60 * 60 * 1000; // pasa el tiempo de reintento
    await engine.run();
    expect(await getPending(db, 'k1')).toBeNull();
    expect(server.calls.map((c) => c.id)).toEqual(['k1', 'k1']);
    expect(server.records).toHaveLength(1);
  });

  it('ya confirmado desde la web → 409 ALREADY_CONFIRMED → por revisar (sin reintentos)', async () => {
    await insertPending(db, { id: 'k2', userId: 'u', type: 'dividend_skip', method: 'POST', endpoint: skipDividendEndpoint(A), body: { instrument_id: I, month: '2026-11' }, createdAt: '2026-11-30T15:00:00.000Z' });
    const server = new FakeServer();
    server.script = [{ status: 409, code: 'ALREADY_CONFIRMED', message: 'Esta ocurrencia ya estaba confirmada u omitida' }];
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => Date.parse('2026-11-30T16:00:00.000Z') });
    expect(await engine.run()).toMatchObject({ review: 1 });
    expect(await getPending(db, 'k2')).toMatchObject({ status: 'por_revisar', last_error_code: 'ALREADY_CONFIRMED' });
  });
});
