// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { ProjectionMonth, ProjectionResponse } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { FreeThisMonthCard } from '@/components/projection/FreeThisMonthCard';

// Fase 8b-2 — tarjeta "Libre estimado este mes" (solo lectura, del paquete).
const M: ProjectionMonth = {
  month: '2026-11', income: '20000.00', income_by_category: [], yields: '400.00', variable_expense: '12000.00', fixed: '5000.00',
  fixed_estimated: '450.00', installments: '1000.00', free: '2400.00', contributions: '3000.00', free_after: '-600.00', balance: '10000.00', below_cushion: false,
};
const P = (over: Partial<ProjectionResponse> = {}): ProjectionResponse => ({
  horizon: 3, current_month: '2026-11', available: true,
  basis: { months: ['2026-09', '2026-10'], complete: false, income_avg: '20000.00', yields_avg: '400.00', expense_avg: '18000.00', variable_avg: '12000.00' },
  cushion: '5000.00', starting_balance: '10000.00', current: M, months: [], general: [], below_cushion_months: ['2026-12', '2027-01'],
  priority: { free_monthly: '0.00', plans: [] }, fixed_items: [], installment_items: [], ...over,
});

describe('libre estimado este mes', () => {
  it('libre después de aportaciones con su desglose, aviso de colchón y de menos de 3 meses', async () => {
    const r = await render(createElement(FreeThisMonthCard, { p: P() }));
    expect(r.errors).toEqual([]);
    const t = r.text();
    expect(t).toContain('Libre estimado este mes');
    expect(t).toContain('Ingresos promedio$20,400.00');
    expect(t).toContain('Fijos y servicios (incluye estimado)−$5,000.00');
    expect(t).toContain('Aportaciones a metas−$3,000.00');
    expect(t).toContain('2 de los próximos 3 meses quedarían bajo tu colchón');
    expect(t).toContain('menos de 3 meses completos');
    await r.unmount();
  });
});
