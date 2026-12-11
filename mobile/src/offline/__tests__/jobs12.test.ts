import { beforeEach, describe, expect, it } from 'vitest';
import { cleanOrigin, kindOrigin, originSuggestions } from '@/lib/jobMath';
import { createSyncEngine } from '../engine';
import { accountDeltaCents, parsePending } from '../pendingEffects';
import { TYPE_LABEL } from '../reasons';
import { getPending, insertPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp, SqlDb } from '../types';
import { QUICK_SALE_ENDPOINT } from '../jobKey';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

// Fase 11-2 — venta rápida de un artículo desde el teléfono, con su origen (texto
// libre con sugerencias del paquete), también sin conexión. Sin inventario ni costo.

const ACC = '55555555-5555-4555-8555-555555555555';

describe('tipo y origen en el teléfono', () => {
  it('origen limpio (vacío = sin origen) y etiqueta tipo · origen (sin tipo = servicio; desconocido = crudo)', () => {
    expect(cleanOrigin('  Mercado   Libre ')).toBe('Mercado Libre');
    expect(cleanOrigin('   ')).toBeNull();
    expect(cleanOrigin('x'.repeat(80))).toHaveLength(60);
    expect(kindOrigin({ kind: 'item', origin: 'Mercado Libre' })).toBe('Artículo · Mercado Libre');
    expect(kindOrigin({ origin: null })).toBe('Servicio'); // servidor < v1.24.0
    expect(kindOrigin({ kind: 'rental', origin: null })).toBe('rental');
  });

  it('sugerencias: los ya usados que contienen lo escrito, sin repetir mayúsculas; nada si ya coincide', () => {
    const known = ['Mercado Libre', 'Facebook', 'mercado libre', null, 'En persona'];
    expect(originSuggestions(known, '')).toEqual(['Mercado Libre', 'Facebook', 'En persona']);
    expect(originSuggestions(known, 'merc')).toEqual(['Mercado Libre']);
    expect(originSuggestions(known, 'PERSONA')).toEqual(['En persona']);
    expect(originSuggestions(known, 'mercado  libre')).toEqual([]);
    expect(originSuggestions(['a', 'b', 'c'], '', 2)).toEqual(['a', 'b']);
  });

  it('venta de artículo en la cola: depósito del neto con su descripción; etiqueta "Venta"', () => {
    const op: PendingOp = {
      id: 'k1', user_id: 'u', type: 'job_quick_sale', method: 'POST', endpoint: QUICK_SALE_ENDPOINT,
      body: JSON.stringify({ description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', account_id: ACC, date: '2026-11-30', net_amount: 800, invoiced: false, breakdown: null }),
      created_at: '2026-11-30T15:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
    };
    const p = parsePending(op);
    expect([p.effect, p.amountCents, p.description]).toEqual(['debit_deposit', 80000, 'Audífonos']);
    expect(accountDeltaCents([p], ACC)).toBe(80000);
    expect(TYPE_LABEL.job_quick_sale).toBe('Venta');
  });
});

describe('cola: venta de artículo sin conexión repetida = un solo registro', () => {
  let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
  beforeEach(async () => {
    db = nodeSqlDb();
    await migrateOfflineSchema(db);
  });

  it('respuesta perdida → reintento con la misma Idempotency-Key → un solo registro, con tipo y origen', async () => {
    const body = { description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', account_id: ACC, date: '2026-11-30', net_amount: 800, invoiced: false, breakdown: null };
    await insertPending(db, { id: 'k9', userId: 'u', type: 'job_quick_sale', method: 'POST', endpoint: QUICK_SALE_ENDPOINT, body, createdAt: '2026-11-30T15:00:00.000Z' });
    const server = new FakeServer();
    server.script = ['lost', 'ok'];
    let now = Date.parse('2026-11-30T16:00:00.000Z');
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => now });
    await engine.run();
    now += 60 * 60 * 1000;
    await engine.run();
    expect(await getPending(db, 'k9')).toBeNull();
    expect(server.calls.map((c) => c.id)).toEqual(['k9', 'k9']);
    expect(server.records).toHaveLength(1);
    expect(JSON.parse(server.records[0]!.body)).toMatchObject({ kind: 'item', origin: 'Mercado Libre' });
  });
});
