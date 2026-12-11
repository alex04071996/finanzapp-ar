import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createSyncEngine, messageText, type SendResult } from '../engine';
import { getPending, insertPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp } from '../types';
import { nodeSqlDb } from './nodeSqlDb';

// ─────────────────────────────────────────────────────────────────────────
// Integración del motor contra el API de DESARROLLO (opcional): se ejecuta solo
// con FZ_DEV_API (p. ej. http://localhost:3001) y FZ_DEV_TOKEN (token temporal de
// el script de sesión de dev de la instancia, pasado por entorno; nunca se escribe). Registra un gasto
// de prueba de 1.00, comprueba la idempotencia real y lo BORRA al terminar.
// ─────────────────────────────────────────────────────────────────────────

const API = process.env.FZ_DEV_API;
const TOKEN = process.env.FZ_DEV_TOKEN;
const RUN = Boolean(API && TOKEN);
const created: string[] = [];

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

const replayed: boolean[] = [];
async function send(op: PendingOp): Promise<SendResult> {
  try {
    const r = await call(op.method, op.endpoint, JSON.parse(op.body), { 'Idempotency-Key': op.id });
    replayed.push(r.headers.get('idempotent-replayed') === 'true');
    if (r.status >= 200 && r.status < 300) {
      if (typeof r.json.id === 'string') created.push(r.json.id);
      return { kind: 'ok', status: r.status };
    }
    return { kind: 'http', status: r.status, code: r.json.code as string | undefined, message: messageText(r.json.message) };
  } catch (e) {
    return { kind: 'network', message: (e as Error).message };
  }
}

(RUN ? describe : describe.skip)('motor contra el API de dev (Fase 6-2)', () => {
  afterAll(async () => {
    for (const id of new Set(created)) await call('DELETE', `/api/debit/transactions/${id}`);
  });

  it('envía con Idempotency-Key, repite sin duplicar tras una respuesta perdida y marca los rechazos', async () => {
    const overview = await call('GET', '/api/debit/accounts/overview');
    const items = overview.json.items as { id: string; principal_balance: string }[];
    const acc = items.find((a) => Number(a.principal_balance) >= 5)!;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
    const description = `zz prueba 6-2 motor ${Date.now()}`;
    const body = { type: 'expense', account_id: acc.id, amount: 1, description, transaction_date: today };

    // "Respuesta perdida": el servidor ya lo registró con esta clave (envío directo).
    const key = randomUUID();
    const first = await call('POST', '/api/debit/transactions', body, { 'Idempotency-Key': key });
    expect(first.status).toBe(201);
    created.push(first.json.id as string);

    const db = nodeSqlDb();
    await migrateOfflineSchema(db);
    const base = { userId: 'dev', method: 'POST' as const, endpoint: '/api/debit/transactions', createdAt: new Date().toISOString() };
    await insertPending(db, { ...base, id: key, type: 'debit_expense', body });
    const rejected = randomUUID();
    await insertPending(db, { ...base, id: rejected, type: 'debit_expense', body: { ...body, amount: 99_999_999 }, createdAt: new Date(Date.now() + 1).toISOString() });

    const engine = createSyncEngine({ db, send, refresh: async () => 'unreachable', userId: () => 'dev', now: () => Date.now() });
    const r = await engine.run();
    expect(r).toMatchObject({ stopped: 'done', sent: 1, review: 1 });
    expect(replayed[0]).toBe(true); // el servidor repitió la respuesta: no hay segundo registro
    expect(await getPending(db, rejected)).toMatchObject({ status: 'por_revisar', last_error_code: 'INSUFFICIENT_FUNDS' });

    const feed = await call('GET', `/api/movements?q=${encodeURIComponent(description)}&limit=100`);
    expect((feed.json.items as unknown[]).length).toBe(1); // UNA sola vez
  });
});
