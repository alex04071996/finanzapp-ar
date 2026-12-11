import { beforeEach, describe, expect, it } from 'vitest';
import { routeForTarget } from '@/lib/notificationTargets';
import { getNotificationRoute } from '@/lib/notifications';
import { breakdownBody, breakdownFromBody, breakdownPreview, coveredPct, suggestVat } from '@/lib/jobMath';
import { createSyncEngine } from '../engine';
import { accountDeltaCents, parsePending } from '../pendingEffects';
import { reasonFor, TYPE_LABEL } from '../reasons';
import { getPending, insertPending } from '../repo';
import { migrateOfflineSchema } from '../schema';
import type { PendingOp, SqlDb } from '../types';
import { jobIdOf, jobPaymentEndpoint, QUICK_SALE_ENDPOINT } from '../jobKey';
import { FakeServer } from './fakeServer';
import { nodeSqlDb } from './nodeSqlDb';

// Fase 11-1 — ingresos extra desde el teléfono: cobro de un trabajo y venta de
// servicio, también sin conexión (cola con Idempotency-Key). Una venta cuyo envío
// se repite (respuesta perdida) llega con la MISMA clave: un solo cobro.

const J = '44444444-4444-4444-8444-444444444444';
const ACC = '55555555-5555-4555-8555-555555555555';
const op = (type: PendingOp['type'], endpoint: string, body: object): PendingOp => ({
  id: 'k1', user_id: 'u', type, method: 'POST', endpoint, body: JSON.stringify(body),
  created_at: '2026-11-30T15:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
});

describe('cálculo del desglose en el teléfono (casos a mano)', () => {
  it('10 000 + IVA 1 600 − ret. ISR 1 000 − ret. IVA 1 066.67 → neto 9 533.33; IVA neto 533.33; ingreso 9 000.00', () => {
    const b = { subtotal: '10,000', vat: suggestVat('10000'), isr: '1000', vatWithheld: '1066.67' };
    expect(b.vat).toBe('1600.00');
    expect(breakdownPreview(b)).toEqual({ net: '9533.33', vatPayable: '533.33', income: '9000.00', covered: '11600.00' });
    expect(breakdownBody(b)).toEqual({ subtotal: 10000, vat: 1600, isr_withheld: 1000, vat_withheld: 1066.67 });
    expect(breakdownFromBody(breakdownBody(b))).toEqual({ subtotal: '10000', vat: '1600', isr: '1000', vatWithheld: '1066.67' });
    expect(breakdownPreview({ subtotal: '0', vat: '', isr: '', vatWithheld: '' })).toBeNull();
    expect(coveredPct({ covered: '7000.00', agreed_amount: '12000.00' })).toBe(58);
  });
});

describe('cobros y ventas en la cola', () => {
  it('cobro: trabajo del endpoint, depósito del NETO a la cuenta (saldo con pendientes), etiqueta', () => {
    const c = op('job_payment', jobPaymentEndpoint(J), { account_id: ACC, date: '2026-11-28', net_amount: 9533.33, breakdown: { subtotal: 10000, vat: 1600, isr_withheld: 1000, vat_withheld: 1066.67 }, description: 'Cobro: Sitio web' });
    expect(jobIdOf(c.endpoint)).toBe(J);
    expect(jobIdOf(QUICK_SALE_ENDPOINT)).toBeNull();
    const p = parsePending(c);
    expect([p.effect, p.amountCents, p.date, p.accountId, p.description]).toEqual(['debit_deposit', 953333, '2026-11-28', ACC, 'Cobro: Sitio web']);
    expect(accountDeltaCents([p], ACC)).toBe(953333);
    const s = parsePending(op('job_quick_sale', QUICK_SALE_ENDPOINT, { description: 'Reparación', account_id: ACC, date: '2026-11-29', net_amount: 5000, invoiced: false, breakdown: null }));
    expect([s.effect, s.amountCents, s.description]).toEqual(['debit_deposit', 500000, 'Reparación']);
    expect([TYPE_LABEL.job_payment, TYPE_LABEL.job_quick_sale]).toEqual(['Cobro de trabajo', 'Venta']);
  });

  it('rechazos: trabajo ya cobrado → descartar; cubre de más → corregir', () => {
    expect(reasonFor('JOB_NOT_OPEN', null).suggest).toBe('discard');
    expect(reasonFor('AMOUNT_EXCEEDS_PENDING', 'pendiente 5000.00').suggest).toBe('fix');
  });

  it('avisos: el local abre el trabajo; la alerta, Ingresos extra', () => {
    expect(routeForTarget({ screen: 'job', id: J })).toBe(`/income/${J}`);
    expect(getNotificationRoute('job_payment_due', 'e1', 'job_expected_payment')).toBe('/income');
  });
});

describe('cola: venta de servicio sin conexión repetida = un solo cobro', () => {
  let db: SqlDb & { raw: import('node:sqlite').DatabaseSync };
  beforeEach(async () => {
    db = nodeSqlDb();
    await migrateOfflineSchema(db);
  });

  it('respuesta perdida → reintento con la misma Idempotency-Key → un solo registro en el servidor', async () => {
    await insertPending(db, { id: 'k1', userId: 'u', type: 'job_quick_sale', method: 'POST', endpoint: QUICK_SALE_ENDPOINT, body: { description: 'Logo', account_id: ACC, date: '2026-11-30', net_amount: 5000, invoiced: false }, createdAt: '2026-11-30T15:00:00.000Z' });
    const server = new FakeServer();
    server.script = ['lost', 'ok'];
    let now = Date.parse('2026-11-30T16:00:00.000Z');
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => now });
    await engine.run();
    expect(await getPending(db, 'k1')).toMatchObject({ status: 'pendiente' });
    now += 60 * 60 * 1000;
    await engine.run();
    expect(await getPending(db, 'k1')).toBeNull();
    expect(server.calls.map((c) => c.id)).toEqual(['k1', 'k1']);
    expect(server.records).toHaveLength(1);
  });

  it('cobro de un trabajo que ya se cobró en la web → 409 JOB_NOT_OPEN → por revisar (sin reintentos)', async () => {
    await insertPending(db, { id: 'k2', userId: 'u', type: 'job_payment', method: 'POST', endpoint: jobPaymentEndpoint(J), body: { account_id: ACC, date: '2026-11-30', net_amount: 100 }, createdAt: '2026-11-30T15:00:00.000Z' });
    const server = new FakeServer();
    server.script = [{ status: 409, code: 'JOB_NOT_OPEN', message: 'El trabajo ya está cobrado' }];
    const engine = createSyncEngine({ db, send: server.send, refresh: server.refresh, userId: () => 'u', now: () => Date.parse('2026-11-30T16:00:00.000Z') });
    expect(await engine.run()).toMatchObject({ review: 1 });
    expect(await getPending(db, 'k2')).toMatchObject({ status: 'por_revisar', last_error_code: 'JOB_NOT_OPEN' });
  });
});
