import { beforeEach, describe, expect, it } from 'vitest';
import type { RecurringTemplate } from '@finanzapp/contracts';
import { createSyncEngine } from '../engine';
import { accountDeltaCents, cardDebtWithPendings, parsePending } from '../pendingEffects';
import { reasonFor } from '../reasons';
import { getPending, insertPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp, SqlDb } from '../types';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

// Fase 8a-1 — confirmar/omitir recurrentes sin conexión: efecto según la
// plantilla en caché, motivo legible y 409 ALREADY_CONFIRMED → "Por revisar".

const tpl = (over: Partial<RecurringTemplate>): RecurringTemplate => ({
  id: 't1', kind: 'debit_expense', account: { id: 'A', name: 'Banco Centro', archived: false }, to_account: null, card: null, plan: null, loan: null,
  description: 'Renta', amount: '7000.00', category: null, cashback_percentage: null, mode: 'confirm', status: 'active',
  paused_reason: null, next_dates: [], pending_count: 1, created_at: '', updated_at: '', frequency: 'monthly',
  interval_months: null, start_date: '2026-01-01', end_type: 'none', end_date: null, max_occurrences: null, ...over,
});
const op = (type: PendingOp['type'], endpoint: string, body: object): PendingOp => ({
  id: `p-${Math.random()}`, user_id: 'u', type, method: 'POST', endpoint, body: JSON.stringify(body),
  created_at: '2026-11-25T10:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
});
const confirm = (t: string, date: string, body: object) => op('recurring_confirm', `/api/recurring/templates/${t}/occurrences/${date}/confirm`, body);

describe('efectos de una confirmación recurrente sin conexión', () => {
  const templates = new Map([
    ['t1', tpl({})],
    ['luz', tpl({ id: 'luz', description: 'Luz', amount: null })],
    ['buy', tpl({ id: 'buy', kind: 'credit_purchase', account: null, card: { id: 'C', name: 'Banco Sur', archived: false }, amount: '199.00' })],
    ['tr', tpl({ id: 'tr', kind: 'transfer', to_account: { id: 'B', name: 'Ahorro', archived: false }, amount: '500.00' })],
  ]);
  const look = (id: string) => templates.get(id);

  it('toma cuenta, monto (fijo o el capturado) y tipo de la plantilla', () => {
    const fixed = parsePending(confirm('t1', '2026-12-01', { amount: 7000, date: '2026-12-01' }), look);
    expect([fixed.type, fixed.effect, fixed.accountId, fixed.amountCents, fixed.description, fixed.dueDate]).toEqual([
      'recurring_confirm', 'debit_expense', 'A', 700000, 'Renta', '2026-12-01',
    ]);
    const variable = parsePending(confirm('luz', '2026-11-30', { amount: 432.1, date: '2026-11-28' }), look);
    expect([variable.amountCents, variable.date]).toEqual([43210, '2026-11-28']);
    expect(accountDeltaCents([fixed, variable], 'A')).toBe(-(700000 + 43210));
    // Compra → deuda de la tarjeta; traspaso → ambas cuentas.
    const buy = parsePending(confirm('buy', '2026-11-25', {}), look);
    expect(cardDebtWithPendings({ deuda_ciclo_anterior: '0.00', deuda_ciclo_actual: '100.00', deuda_total: '100.00' }, [buy], 'C').deuda_total).toBe('299.00');
    const tr = parsePending(confirm('tr', '2026-11-25', { amount: 500 }), look);
    expect([accountDeltaCents([tr], 'A'), accountDeltaCents([tr], 'B')]).toEqual([-50000, 50000]);
  });

  it('omitir no mueve saldos; sin la plantilla en caché, tampoco (no se adivina)', () => {
    const skip = parsePending(op('recurring_skip', '/api/recurring/templates/t1/occurrences/2026-12-01/skip', {}), look);
    expect([skip.effect, accountDeltaCents([skip], 'A')]).toEqual(['legacy', 0]);
    const unknown = parsePending(confirm('zzz', '2026-12-01', { amount: 10 }));
    expect([unknown.effect, unknown.templateId, accountDeltaCents([unknown], 'A')]).toEqual(['legacy', 'zzz', 0]);
  });

  it('motivos: ALREADY_CONFIRMED y TEMPLATE_PAUSED se descartan', () => {
    expect(reasonFor('ALREADY_CONFIRMED', null)).toMatchObject({ title: 'Ya estaba confirmada', suggest: 'discard' });
    expect(reasonFor('TEMPLATE_PAUSED', null).suggest).toBe('discard');
  });
});

describe('cola: 409 ALREADY_CONFIRMED → "Por revisar" (sin reintentos)', () => {
  let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
  beforeEach(async () => {
    db = nodeSqlDb();
    await migrateOfflineSchema(db);
  });

  it('una confirmación ya hecha desde la web queda por revisar; la siguiente de la cola sí se envía', async () => {
    const endpoint = '/api/recurring/templates/t1/occurrences/2026-12-01/confirm';
    await insertPending(db, { id: 'k1', userId: 'u', type: 'recurring_confirm', method: 'POST', endpoint, body: { amount: 7000 }, createdAt: '2026-11-25T10:00:00.000Z' });
    await insertPending(db, { id: 'k2', userId: 'u', type: 'debit_expense', method: 'POST', endpoint: '/api/debit/transactions', body: { amount: 1 }, createdAt: '2026-11-25T10:00:01.000Z' });
    const server = new FakeServer();
    server.script = [{ status: 409, code: 'ALREADY_CONFIRMED', message: 'Esta ocurrencia ya estaba confirmada u omitida' }, 'ok'];
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => Date.parse('2026-11-25T12:00:00.000Z') });
    expect(await engine.run()).toMatchObject({ sent: 1, review: 1 });
    expect(await getPending(db, 'k1')).toMatchObject({ status: 'por_revisar', last_error_code: 'ALREADY_CONFIRMED' });
    expect(await getPending(db, 'k2')).toBeNull();
  });
});
