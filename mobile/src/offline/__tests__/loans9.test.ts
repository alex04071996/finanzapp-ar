import { describe, expect, it, vi } from 'vitest';
import type { RecurringTemplate } from '@finanzapp/contracts';
import { accountDeltaCents, homeWithPendings, parsePending } from '../pendingEffects';
import { pendingSpendEntries } from '../useBudget';
import type { PendingOp } from '../types';

vi.mock('../runtime', () => ({ useOfflineData: () => ({ offline: true, bundle: null, updatedAt: null }), useSyncStore: { getState: () => ({ bundle: null }) } }));
vi.mock('@/api/endpoints/budget', () => ({ budgetApi: { month: vi.fn() } }));

// Fase 9-1 — confirmar el pago de un préstamo sin conexión: sale de la cuenta
// (saldo con pendientes) por la cuota de la tabla, pero NO es gasto del presupuesto.

const tpl = (over: Partial<RecurringTemplate>): RecurringTemplate => ({
  id: 'L', kind: 'loan_payment', account: { id: 'A', name: 'Nómina', archived: false }, to_account: null, card: null, plan: null,
  loan: { id: 'l1', name: 'BBVA', archived: false }, description: 'Pago: BBVA', amount: '1804.59', category: null, cashback_percentage: null,
  mode: 'confirm', status: 'active', paused_reason: null, next_dates: [], pending_count: 1, created_at: '', updated_at: '', frequency: 'monthly',
  interval_months: null, start_date: '2026-10-15', end_type: 'count', end_date: null, max_occurrences: 6, ...over,
});
const confirm = (body: object): PendingOp => ({
  id: 'p1', user_id: 'u', type: 'recurring_confirm', method: 'POST', endpoint: '/api/recurring/templates/L/occurrences/2026-12-15/confirm',
  body: JSON.stringify(body), created_at: '2026-12-15T10:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
});
const look = (id: string) => (id === 'L' ? tpl({}) : undefined);

describe('pago de préstamo confirmado sin conexión', () => {
  it('sale de la cuenta por la cuota de la tabla (ignora otro monto)', () => {
    const p = parsePending(confirm({ amount: 50 }), look);
    expect([p.effect, p.amountCents, p.accountId, p.date]).toEqual(['loan_payment', 180459, 'A', '2026-12-15']);
    expect(accountDeltaCents([p], 'A')).toBe(-180459);
    expect(homeWithPendings({ net_position: '10000.00', debit_total_balance: '10000.00', deuda_a_pagar: '0.00', deuda_total_credito: '0.00' }, [p], {})).toMatchObject({
      debit_total_balance: '8195.41',
      net_position: '8195.41',
    });
  });

  it('no cuenta en el presupuesto (el capital no es gasto; interés + IVA los registra el servidor)', () => {
    const p = parsePending(confirm({}), look);
    expect(pendingSpendEntries([p], '2026-12')).toEqual([]);
  });
});
