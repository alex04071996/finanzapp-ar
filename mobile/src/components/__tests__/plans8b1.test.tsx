// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { Plan, RecurringTemplate } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { AvailableLine, PlanRow, planHint } from '@/components/plans/PlanRows';
import { accountDeltaCents, parsePending } from '@/offline/pendingEffects';
import type { PendingOp } from '@/offline/types';

// Fase 8b-1 — metas en el móvil (solo lectura) y la confirmación sin conexión de
// una "aportación a meta": virtual, no mueve saldos proyectados.

const P = (over: Partial<Plan> = {}): Plan => ({
  id: 'p1', kind: 'saving', name: 'Viaje', target_amount: '12000.00', target_date: '2027-04-30', priority: 0, status: 'active', note: null,
  saved: '2500.00', remaining: '9500.00', pct: 20.8, movement: null, contributions_count: 2, recurring_template_ids: [], completed_at: null,
  cancelled_at: null, created_at: '2026-10-01T00:00:00Z',
  suggestion: { pace: 'on_track', monthly: '1583.34', fortnightly: '730.77', months_left: 6, fortnights_left: 13, estimated_month: null, avg_monthly_last3: null },
  ...over,
});

describe('metas (solo lectura)', () => {
  it('fila con avance y sugerencia; disponible sin comprometer con aviso si se aparta de más', async () => {
    const r = await render(
      createElement('div', null,
        createElement(AvailableLine, { summary: { debit_balance: '6000.00', reserved: '6500.00', available_uncommitted: '-500.00', overcommitted: true } }),
        createElement(PlanRow, { p: P() }),
      ),
    );
    expect(r.errors).toEqual([]);
    const t = r.text();
    expect(t).toContain('Disponible sin comprometer');
    expect(t).toContain('Tus metas apartan más de lo que hay en débito');
    expect(t).toContain('Viaje');
    expect(t).toContain('20.8 %');
    await r.unmount();
    expect(planHint(P({ suggestion: { ...P().suggestion, pace: 'no_date', estimated_month: '2027-07' } }))).toBe('Sin fecha · a este ritmo: 2027-07');
    expect(planHint(P({ suggestion: { ...P().suggestion, pace: 'overdue', monthly: '200.00' } }))).toContain('Atrasada');
  });
});

describe('aportación a meta en la cola (sin conexión)', () => {
  it('confirmarla no cambia el saldo proyectado de ninguna cuenta', () => {
    const tpl = { id: 't1', kind: 'plan_contribution', description: 'Aportación: Viaje', amount: '1500.00', account: null, to_account: null, card: null, plan: { id: 'p1', name: 'Viaje', archived: false }, category: null } as unknown as RecurringTemplate;
    const op = {
      id: 'o1', user_id: 'u', type: 'recurring_confirm', method: 'POST', endpoint: '/api/recurring/templates/t1/occurrences/2026-11-30/confirm',
      body: '{}', created_at: '2026-11-26T00:00:00Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
    } as unknown as PendingOp;
    const p = parsePending(op, (id) => (id === 't1' ? tpl : undefined));
    expect(p).toMatchObject({ effect: 'legacy', description: 'Aportación: Viaje', amountCents: 150000, accountId: null });
    expect(accountDeltaCents([p], 'cualquier-cuenta')).toBe(0);
  });
});
