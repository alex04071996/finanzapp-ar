import { beforeEach, describe, expect, it } from 'vitest';
import { createSyncEngine, retryDelayMs, STALE_AFTER_MS } from '../engine';
import { counts, insertPending, listByStatus, getPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingType, SqlDb } from '../types';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

const USER = 'u-1';
const NOW = Date.parse('2026-11-24T18:00:00Z');
const DAY = 86_400_000;

let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
let server: FakeServer;
let sessionLost = 0;
let user: string | null = USER;
let seq = 0;

const engine = () =>
  createSyncEngine({
    db,
    send: server.send,
    refresh: server.refresh,
    userId: () => user,
    now: () => NOW,
    onSessionLost: () => {
      sessionLost++;
    },
  });

async function add(opts: { ageMs?: number; type?: PendingType; user?: string; amount?: number } = {}) {
  seq++;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  await insertPending(db, {
    id,
    userId: opts.user ?? USER,
    type: opts.type ?? 'debit_expense',
    method: 'POST',
    endpoint: '/api/debit/transactions',
    body: { type: 'expense', amount: opts.amount ?? seq, description: `p${seq}` },
    createdAt: new Date(NOW - (opts.ageMs ?? 60_000) + seq).toISOString(),
  });
  return id;
}

beforeEach(async () => {
  db = nodeSqlDb();
  await migrateOfflineSchema(db);
  server = new FakeServer();
  sessionLost = 0;
  user = USER;
  seq = 0;
});

describe('motor de sincronización (Fase 6-2)', () => {
  it('2xx: envía en orden de creación con su id como Idempotency-Key y los elimina', async () => {
    const ids = [await add(), await add(), await add()];
    const r = await engine().run();
    expect(r).toMatchObject({ stopped: 'done', sent: 3, review: 0 });
    expect(server.calls.map((c) => c.id)).toEqual(ids);
    expect(server.records.map((x) => x.key)).toEqual(ids);
    expect(await counts(db, USER)).toEqual({ pendiente: 0, por_revisar: 0 });
  });

  it('red caída: sigue pendiente (+1 intento), la corrida se detiene y no salta el orden', async () => {
    const [a, b] = [await add(), await add()];
    server.script = ['network'];
    const r = await engine().run();
    expect(r.stopped).toBe('retryable');
    expect(r.lastError).toEqual({ code: 'NETWORK', message: 'Network Error' });
    expect(server.calls.map((c) => c.id)).toEqual([a]); // b no se intentó
    expect(await getPending(db, a)).toMatchObject({ status: 'pendiente', attempts: 1, last_error_code: 'NETWORK' });
    expect(await getPending(db, b)).toMatchObject({ status: 'pendiente', attempts: 0 });
    // Al volver la red se envían los dos, en orden.
    const r2 = await engine().run();
    expect(r2).toMatchObject({ stopped: 'done', sent: 2 });
    expect(server.records.map((x) => x.key)).toEqual([a, b]);
  });

  it('5xx: transitorio, sigue pendiente', async () => {
    const a = await add();
    server.script = ['e500'];
    expect((await engine().run()).stopped).toBe('retryable');
    expect(await getPending(db, a)).toMatchObject({ status: 'pendiente', attempts: 1, last_error_code: 'HTTP_500' });
    expect(server.records).toHaveLength(0);
  });

  it('401 con renovación: renueva una vez y reintenta el mismo pendiente', async () => {
    await add();
    await add();
    server.tokenValid = false;
    const r = await engine().run();
    expect(r).toMatchObject({ stopped: 'done', sent: 2 });
    expect(server.refreshCalls).toBe(1);
    expect(sessionLost).toBe(0);
  });

  it('401 sin renovación: se detiene conservando TODO (rechazada → a login; sin red → no)', async () => {
    const [a, b] = [await add(), await add()];
    server.tokenValid = false;
    server.refreshWith = 'unauthorized';
    const r = await engine().run();
    expect(r.stopped).toBe('auth');
    expect(sessionLost).toBe(1);
    for (const id of [a, b]) expect(await getPending(db, id)).toMatchObject({ status: 'pendiente', attempts: 0 });

    server.refreshWith = 'unreachable';
    expect((await engine().run()).stopped).toBe('auth');
    expect(sessionLost).toBe(1); // sin red no se cierra la sesión
    expect(await counts(db, USER)).toEqual({ pendiente: 2, por_revisar: 0 });
  });

  // Fase 13-2 (auditoría H-1, N-2): el backend puede revocar la sesión completa
  // al detectar el reuso de un refresh token ya reemplazado (posible robo). Para
  // el motor esto es indistinguible de cualquier otro 401 sin renovación posible:
  // la cola queda intacta (ver prueba anterior) y, tras el re-login, se sincroniza
  // con normalidad — sin reenvíos de más ni pérdida de pendientes.
  it('N-2 — revocación forzada: la cola sobrevive y, tras el re-login, se sincroniza normal', async () => {
    const [a, b] = [await add(), await add()];
    server.tokenValid = false;
    server.refreshWith = 'unauthorized'; // el backend revocó la sesión (reuso fuera de la gracia)
    const r1 = await engine().run();
    expect(r1.stopped).toBe('auth');
    expect(sessionLost).toBe(1); // onSessionLost() manda a la pantalla de login
    for (const id of [a, b]) expect(await getPending(db, id)).toMatchObject({ status: 'pendiente', attempts: 0 });

    // Re-login: el usuario vuelve a entrar y obtiene una sesión nueva y válida.
    server.tokenValid = true;
    server.refreshWith = 'ok';
    const r2 = await engine().run();
    expect(r2).toMatchObject({ stopped: 'done', sent: 2, review: 0 });
    expect(server.records.map((x) => x.key)).toEqual([a, b]); // los DOS pendientes, ninguno de más
    expect(await counts(db, USER)).toEqual({ pendiente: 0, por_revisar: 0 });
  });

  it('4xx con code: por_revisar con el motivo; NO se elimina y los demás siguen', async () => {
    const [a, b, c] = [await add(), await add(), await add()];
    server.script = ['ok', { status: 400, code: 'INSUFFICIENT_FUNDS', message: 'Saldo insuficiente' }, 'ok'];
    const r = await engine().run();
    expect(r).toMatchObject({ stopped: 'done', sent: 2, review: 1 });
    expect(server.records.map((x) => x.key)).toEqual([a, c]);
    expect(await getPending(db, b)).toMatchObject({
      status: 'por_revisar',
      last_error_code: 'INSUFFICIENT_FUNDS',
      last_error_message: 'Saldo insuficiente',
    });
    // Una corrida posterior no lo reenvía ni lo borra.
    await engine().run();
    expect(server.calls.filter((x) => x.id === b)).toHaveLength(1);
    expect(await listByStatus(db, USER, 'por_revisar')).toHaveLength(1);
  });

  it('4xx de validación (lista de mensajes) y 4xx sin code', async () => {
    const [a, b] = [await add(), await add()];
    server.script = [{ status: 400, code: 'VALIDATION_ERROR', message: ['amount must be a number', 'description should not be empty'] }, { status: 404 }];
    await engine().run();
    expect(await getPending(db, a)).toMatchObject({ last_error_code: 'VALIDATION_ERROR', last_error_message: 'amount must be a number. description should not be empty' });
    expect(await getPending(db, b)).toMatchObject({ status: 'por_revisar', last_error_code: 'UNKNOWN_REJECTION' });
  });

  it('409 IDEMPOTENCY_IN_PROGRESS: transitorio (reintento), no por_revisar', async () => {
    const a = await add();
    server.script = ['in_progress'];
    expect((await engine().run()).stopped).toBe('retryable');
    expect(await getPending(db, a)).toMatchObject({ status: 'pendiente', last_error_code: 'IDEMPOTENCY_IN_PROGRESS' });
    expect((await engine().run()).sent).toBe(1);
  });

  it('más de 25 días: por_revisar STALE_PENDING antes de enviarse; 24 días se envía', async () => {
    const old = await add({ ageMs: STALE_AFTER_MS + 60_000 });
    const young = await add({ ageMs: 24 * DAY });
    const r = await engine().run();
    expect(r).toMatchObject({ sent: 1, review: 1 });
    expect(server.calls.map((c) => c.id)).toEqual([young]);
    expect(await getPending(db, old)).toMatchObject({ status: 'por_revisar', last_error_code: 'STALE_PENDING' });
  });

  it('respuesta perdida: se reenvía con la MISMA clave y el servidor no lo duplica', async () => {
    const a = await add();
    server.script = ['lost'];
    expect((await engine().run()).stopped).toBe('retryable');
    expect(server.records).toHaveLength(1); // el servidor sí lo registró
    expect(await getPending(db, a)).toMatchObject({ status: 'pendiente' });
    const r = await engine().run();
    expect(r).toMatchObject({ stopped: 'done', sent: 1 });
    expect(server.calls.map((c) => c.id)).toEqual([a, a]);
    expect(server.records).toHaveLength(1); // un solo registro
    expect(await counts(db, USER)).toEqual({ pendiente: 0, por_revisar: 0 });
  });

  it('candado: dos disparos simultáneos comparten la misma corrida (cada pendiente se envía una vez)', async () => {
    await add();
    await add();
    const e = engine();
    const [r1, r2] = await Promise.all([e.run(), e.run()]);
    expect(r1).toBe(r2);
    expect(server.calls).toHaveLength(2);
    expect(e.isRunning()).toBe(false);
  });

  it('"enviando" interrumpido (la app murió) vuelve a la cola y se reenvía con su clave', async () => {
    const a = await add();
    db.raw.prepare("UPDATE sync_pending SET status = 'enviando' WHERE id = ?").run(a);
    expect((await engine().run()).sent).toBe(1);
    expect(server.calls.map((c) => c.id)).toEqual([a]);
  });

  it('solo envía los pendientes del usuario con sesión; los heredados (sin usuario) se adoptan', async () => {
    const mine = await add();
    const other = await add({ user: 'u-2' });
    db.raw.prepare("INSERT INTO sync_pending (id, user_id, type, method, endpoint, body, created_at) VALUES ('legacy-1', NULL, 'debit_expense', 'POST', '/api/debit/transactions', '{}', ?)").run(new Date(NOW - 1000).toISOString());
    const r = await engine().run();
    expect(r.sent).toBe(2);
    expect(server.calls.map((c) => c.id).sort()).toEqual(['legacy-1', mine].sort());
    expect(await getPending(db, other)).toMatchObject({ status: 'pendiente', user_id: 'u-2' });
    user = null;
    expect((await engine().run()).stopped).toBe('no_user');
  });

  it('reintentos espaciados: 15 s → 30 s → 1 → 2 → 5 → 15 min (tope)', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(retryDelayMs)).toEqual([15_000, 30_000, 60_000, 120_000, 300_000, 900_000, 900_000]);
  });
});
