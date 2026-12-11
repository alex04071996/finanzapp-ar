// @vitest-environment jsdom
import { createElement } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BudgetLine, BudgetMonthResponse } from '@finanzapp/contracts';
import { render } from '@/test/render';
import type { ParsedPending } from '@/offline/pendingEffects';

// Fase 8a-2 — presupuesto en el móvil: los cruces de umbral son el MISMO archivo
// que en la web; el aviso al registrar cuenta los pendientes sin enviar del mes
// (también sin conexión); la fila muestra el estado con texto (no solo color).

vi.mock('@/offline/runtime', () => ({ useOfflineData: () => ({ offline: true, bundle: null, updatedAt: null }), useSyncStore: { getState: () => ({ bundle: null }) } }));
vi.mock('@/api/endpoints/budget', () => ({ budgetApi: { month: vi.fn() } }));

import { budgetNoticeFor, pendingSpendEntries } from '@/offline/useBudget';
import { BudgetLineRow } from '@/components/budget/BudgetRows';

const L = (over: Partial<BudgetLine>): BudgetLine => ({
  key: 'SUPERMERCADO', limit: '1000.00', limit_source: 'base', base_limit: '1000.00', spent: '700.00', committed: '0.00',
  committed_estimated: '0.00', available: '300.00', pct_used: 70, pct_with_committed: 70, status: 'ok', ...over,
});
const budget: Pick<BudgetMonthResponse, 'month' | 'global' | 'categories'> = {
  month: '2026-11',
  global: L({ key: 'GLOBAL', limit: '10000.00', spent: '7000.00' }),
  categories: [L({})],
};
const P = (over: Partial<ParsedPending>): ParsedPending =>
  ({ op: { id: 'p1' }, type: 'debit_expense', effect: 'debit_expense', templateId: null, dueDate: null, date: '2026-11-20', description: 'x',
    amountCents: 5000, cardId: null, accountId: 'a', toAccountId: null, installments: null, category: 'SUPERMERCADO', ...over }) as ParsedPending;

describe('cruces de umbral (copia idéntica a la web)', () => {
  it('mobile/src/lib/budgetCrossings.ts = web/src/features/budget/crossings.ts', () => {
    const root = path.resolve(__dirname, '../../../..');
    expect(fs.readFileSync(path.join(root, 'mobile/src/lib/budgetCrossings.ts'), 'utf8')).toBe(
      fs.readFileSync(path.join(root, 'web/src/features/budget/crossings.ts'), 'utf8'),
    );
  });
});

describe('aviso al registrar (caché + pendientes)', () => {
  it('sin pendientes: 700 + 120 cruza el 80 %', () => {
    expect(budgetNoticeFor(budget, [], { category: 'SUPERMERCADO', amount: 120, date: '2026-11-26' })).toBe('Supermercado llegó al 82 % de su límite');
  });
  it('los pendientes del mes ya cuentan: 700 + 150 pendiente (85 %) + 50 → no repite el 80 %', () => {
    const active = [P({ amountCents: 15000 })];
    expect(budgetNoticeFor(budget, active, { category: 'SUPERMERCADO', amount: 50, date: '2026-11-26' })).toBeNull();
    expect(budgetNoticeFor(budget, active, { category: 'SUPERMERCADO', amount: 200, date: '2026-11-26' })).toBe('Supermercado: límite rebasado (105 %)');
  });
  it('pendientes de otro mes, depósitos y el que se edita no cuentan; un gasto de otro mes no avisa', () => {
    const active = [P({ date: '2026-10-30', amountCents: 50000 }), P({ op: { id: 'd' } as never, effect: 'debit_deposit', amountCents: 50000 }), P({ op: { id: 'me' } as never, amountCents: 50000 })];
    expect(pendingSpendEntries(active, '2026-11', 'me')).toEqual([]);
    expect(budgetNoticeFor(budget, active, { category: 'SUPERMERCADO', amount: 400, date: '2026-12-01' })).toBeNull();
    expect(budgetNoticeFor(null, [], { category: 'SUPERMERCADO', amount: 400, date: '2026-11-26' })).toBeNull();
  });
  it('sin categoría solo cuenta para el global; compras pendientes también', () => {
    const active = [P({ effect: 'credit_purchase', type: 'credit_purchase', category: null, amountCents: 50000 })];
    expect(budgetNoticeFor(budget, active, { category: null, amount: 600, date: '2026-11-26' })).toBe('Global llegó al 81 % de su límite');
  });
});

describe('fila del presupuesto', () => {
  it('rebasado: texto "Excedido por" (no solo color) y etiqueta accesible', async () => {
    const r = await render(createElement(BudgetLineRow, { line: L({ key: 'TRANSPORTE', spent: '1220.00', available: '-220.00', pct_used: 122, status: 'over', limit_source: 'month' }) }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Excedido por');
    expect(r.text()).toContain('ajustado');
    await r.unmount();
  });
});
