import { beforeEach, describe, expect, it } from 'vitest';
import { createSyncEngine } from '../engine';
import {
  accountDeltaCents,
  accountShortfallWarning,
  cardDebtWithPendings,
  cycleChargedWithPendings,
  homeWithPendings,
  logoutBlockMessage,
  parsePending,
  paymentExceedsDebtWarning,
} from '../pendingEffects';
import { reasonFor } from '../reasons';
import { canEdit, discardPending, getPending, insertPending, listForUser, replacePending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp, PendingType, SqlDb } from '../types';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

let n = 0;
function op(type: PendingType, body: object, over: Partial<PendingOp> = {}, endpoint = '/x'): PendingOp {
  n++;
  return {
    id: `id-${n}`,
    user_id: 'u',
    type,
    method: 'POST',
    endpoint,
    body: JSON.stringify(body),
    created_at: `2026-11-24T10:00:0${n % 10}.000Z`,
    status: 'pendiente',
    attempts: 0,
    last_error_code: null,
    last_error_message: null,
    last_attempt_at: null,
    ...over,
  };
}
const P = (...ops: PendingOp[]) => ops.map((o) => parsePending(o));
const pay = (cardId: string, amount: number, account = 'A', over: Partial<PendingOp> = {}) =>
  op('card_payment', { amount_paid: amount, debit_account_id: account }, over, `/api/credit/cards/${cardId}/payment`);
const buy = (cardId: string, amount: number, months?: number) =>
  op('credit_purchase', { card_id: cardId, amount, description: 'compra', transaction_date: '2026-11-24', is_installment: !!months, total_installments: months });

describe('"Con pendientes" (Fase 6-3)', () => {
  it('cuenta: depósitos y traspasos entrantes suman; gastos, traspasos salientes y pagos restan; por_revisar no cuenta', () => {
    const ps = P(
      op('debit_deposit', { account_id: 'A', amount: 100 }),
      op('debit_expense', { account_id: 'A', amount: 30.5 }),
      op('transfer', { from_account_id: 'A', to_account_id: 'B', amount: 20 }),
      op('transfer', { from_account_id: 'B', to_account_id: 'A', amount: 5 }),
      pay('K', 10, 'A'),
      op('debit_expense', { account_id: 'A', amount: 999 }, { status: 'por_revisar' }),
    );
    expect(accountDeltaCents(ps, 'A')).toBe(10000 - 3050 - 2000 + 500 - 1000);
    expect(accountDeltaCents(ps, 'B')).toBe(2000 - 500);
  });

  it('tarjeta: compra a meses suma la cuota HALF_UP al ciclo actual; el pago va primero a la deuda anterior', () => {
    const debt = { deuda_ciclo_anterior: '100.00', deuda_ciclo_actual: '50.00', deuda_total: '150.00' };
    const ps = P(buy('K', 100.01, 2), buy('K', 10), pay('K', 120), buy('OTRA', 999));
    // cuota 100.01/2 = 50.005 → 50.01; actual = 50 + 50.01 + 10 = 110.01; pago 120: 100 al anterior, 20 al actual.
    expect(cardDebtWithPendings(debt, ps, 'K')).toEqual({ deuda_ciclo_anterior: '0.00', deuda_ciclo_actual: '90.01', deuda_total: '90.01' });
    expect(cycleChargedWithPendings('50.00', ps, 'K')).toBe('110.01');
  });

  it('Inicio: compras completas a la deuda total; el pago resta del débito, de la deuda y primero de lo "a pagar"', () => {
    const h = { net_position: '500.00', debit_total_balance: '1000.00', deuda_a_pagar: '80.00', deuda_total_credito: '500.00' };
    const ps = P(buy('K', 300, 3), pay('K', 100, 'A'), op('debit_deposit', { account_id: 'A', amount: 50 }), op('transfer', { from_account_id: 'A', to_account_id: 'B', amount: 40 }));
    expect(homeWithPendings(h, ps, { K: '80.00' })).toEqual({
      debit_total_balance: '950.00', // +50 − 100 (el traspaso no cambia el total)
      deuda_a_pagar: '0.00', // 80 del pago van a lo anterior
      deuda_total_credito: '700.00', // +300 − 100
      net_position: '250.00',
    });
  });
});

describe('avisos sin bloqueo (Fase 6-3)', () => {
  it('traspaso/gasto que deja la cuenta en negativo con la caché MENOS los pendientes', () => {
    const ps = P(op('debit_expense', { account_id: 'A', amount: 80 }));
    expect(accountShortfallWarning('100.00', ps, 'A', 20)).toBeNull(); // 100 − 80 − 20 = 0
    expect(accountShortfallWarning('100.00', ps, 'A', 20.01)).toContain('-0.01');
    // Al editar un pendiente, no se cuenta a sí mismo.
    expect(accountShortfallWarning('100.00', ps, 'A', 100, ps[0]!.op.id)).toBeNull();
  });

  it('pago que supera la deuda (con compras y pagos pendientes)', () => {
    const debt = { deuda_ciclo_anterior: '100.00', deuda_ciclo_actual: '0.00', deuda_total: '100.00' };
    const ps = P(buy('K', 50), pay('K', 30));
    expect(paymentExceedsDebtWarning(debt, ps, 'K', 120)).toBeNull(); // 100 + 50 − 30 = 120
    expect(paymentExceedsDebtWarning(debt, ps, 'K', 120.01)).toContain('120.00');
  });

  it('motivos en lenguaje claro (STALE_PENDING pide confirmar que no esté ya registrado)', () => {
    expect(reasonFor('STALE_PENDING', null).detail).toContain('Confirma que no esté ya registrado');
    expect(reasonFor('INSUFFICIENT_FUNDS', 'Saldo insuficiente').title).toBe('Saldo insuficiente');
    expect(reasonFor('NO_OPEN_CYCLE', null).suggest).toBe('discard');
    expect(reasonFor('ALGO_NUEVO', 'x').detail).toContain('(x)');
  });
});

describe('cierre de sesión bloqueado (decisión d)', () => {
  it('sin pendientes ni por revisar se permite; con cualquiera, se bloquea con el motivo', () => {
    expect(logoutBlockMessage({ pendiente: 0, por_revisar: 0 })).toBeNull();
    expect(logoutBlockMessage({ pendiente: 2, por_revisar: 0 })).toContain('2 registros pendientes');
    expect(logoutBlockMessage({ pendiente: 0, por_revisar: 1 })).toContain('1 por revisar');
  });
});

describe('reenvío con clave NUEVA, edición y descarte (Fase 6-3)', () => {
  let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
  const NOW = '2026-11-24T18:00:00.000Z';
  const add = (id: string, over: { status?: string; attempts?: number; created?: string } = {}) =>
    insertPending(db, {
      id,
      userId: 'u',
      type: 'transfer',
      method: 'POST',
      endpoint: '/api/debit/accounts/transfer',
      body: { from_account_id: 'A', to_account_id: 'B', amount: 500 },
      createdAt: over.created ?? '2026-10-01T00:00:00.000Z',
    }).then(() => {
      if (over.status || over.attempts) {
        db.raw.prepare('UPDATE sync_pending SET status = ?, attempts = ? WHERE id = ?').run(over.status ?? 'pendiente', over.attempts ?? 0, id);
      }
    });

  beforeEach(async () => {
    db = nodeSqlDb();
    await migrateOfflineSchema(db);
  });

  it('corregir y reenviar: fila nueva con clave nueva, cuerpo nuevo, al final de la cola; la vieja desaparece', async () => {
    await add('old', { status: 'por_revisar', attempts: 1 });
    await replacePending(db, 'old', 'new', { body: { from_account_id: 'A', to_account_id: 'B', amount: 50 } }, NOW);
    expect(await getPending(db, 'old')).toBeNull();
    expect(await getPending(db, 'new')).toMatchObject({ status: 'pendiente', attempts: 0, created_at: NOW, last_error_code: null, body: '{"from_account_id":"A","to_account_id":"B","amount":50}' });
    // El motor lo envía con la clave NUEVA.
    const server = new FakeServer();
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => Date.parse(NOW) });
    expect(await engine.run()).toMatchObject({ sent: 1 });
    expect(server.calls.map((c) => c.id)).toEqual(['new']);
  });

  it('reintentar sin cambios: mismo cuerpo, clave nueva; un STALE_PENDING no vuelve a saltar (created_at = ahora)', async () => {
    await add('stale', { status: 'por_revisar', attempts: 1, created: '2026-09-01T00:00:00.000Z' });
    await replacePending(db, 'stale', 'fresh', {}, NOW);
    expect(await getPending(db, 'fresh')).toMatchObject({ body: '{"from_account_id":"A","to_account_id":"B","amount":500}', created_at: NOW });
    const server = new FakeServer();
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => Date.parse(NOW) });
    expect(await engine.run()).toMatchObject({ sent: 1, review: 0 });
  });

  it('editar: solo si nunca se intentó enviar (o está por revisar); descartar es explícito y no toca lo que está enviándose', async () => {
    await add('fresh0');
    await add('tried', { attempts: 2 });
    await add('inflight', { status: 'enviando' });
    expect(canEdit((await getPending(db, 'fresh0'))!)).toBe(true);
    expect(canEdit((await getPending(db, 'tried'))!)).toBe(false);
    await expect(replacePending(db, 'tried', 'x', {}, NOW)).rejects.toThrow('Ya se intentó enviar');
    await discardPending(db, 'tried');
    await discardPending(db, 'inflight');
    expect((await listForUser(db, 'u')).map((p) => p.id).sort()).toEqual(['fresh0', 'inflight']);
  });
});

describe('pendientes en las listas, por fecha', () => {
  it('se intercalan en orden descendente; en la misma fecha, el pendiente primero', async () => {
    const { mergeByDateDesc } = await import('../pendingEffects');
    const confirmed = [{ d: '2026-11-24' }, { d: '2026-11-20' }, { d: '2026-11-10' }];
    const ps = P(
      op('debit_expense', { account_id: 'A', amount: 1, transaction_date: '2026-11-20' }),
      op('debit_expense', { account_id: 'A', amount: 2, transaction_date: '2026-11-25' }),
      op('debit_expense', { account_id: 'A', amount: 3, transaction_date: '2026-11-01' }),
    );
    const out = mergeByDateDesc(confirmed, (c) => c.d, ps).map((m) => (m.kind === 'pending' ? `P${m.p.date}` : `C${m.item.d}`));
    expect(out).toEqual(['P2026-11-25', 'C2026-11-24', 'P2026-11-20', 'C2026-11-20', 'C2026-11-10', 'P2026-11-01']);
  });
});
