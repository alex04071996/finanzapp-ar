// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { SummaryResponse, TermInvestment } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { InvestmentRow, liquidityNote, maturityText, phoneToday, resultText, termProgress, termTypeLabel, upcomingMaturities } from '@/components/investments/InvestmentRows';
import { getNotificationRoute } from '@/lib/notifications';
import { routeForTarget } from '@/lib/notificationTargets';
import { homeFromSummary } from '@/offline/selectors';

// Fase 10a-1 — inversiones a plazo en el móvil (solo lectura): fila con avance y
// vencimiento (vencida con ⚠ + texto, con la fecha del teléfono), resultado con
// signo, niveles de liquidez junto a la posición neta y avisos que abren el detalle.

const T = (over: Partial<TermInvestment> = {}): TermInvestment => ({
  id: 'i1', institution: 'Banco Plazo', name: null, type: 'AL_VENCIMIENTO', amount: '100000.00', titles: null, face_value: null,
  annual_rate: '10.0000', day_basis: 360, start_date: '2026-11-02', maturity_date: '2026-11-30', days_to_maturity: 10,
  source_account: { id: 'a1', name: 'Nómina', archived: false }, outflow_recorded: true, status: 'active', overdue: false, isr_rates_applied: [],
  estimate: { days_total: 28, days_elapsed: 7, gross_interest: '777.78', isr: '69.04', isr_segments: [], net_interest: '708.74', expected_total: '100708.74', accrued_gross: '194.45', accrued_isr: '17.26', accrued_net: '177.19' },
  closed_at: null, received_amount: null, payout_account: null, result: null, renewed_from_id: null, renewed_to_id: null, has_movements: true, note: null, created_at: '',
  ...over,
});

describe('inversiones a plazo (solo lectura)', () => {
  it('fila activa: monto, avance, vencimiento y total estimado', async () => {
    const r = await render(createElement(InvestmentRow, { t: T(), today: '2026-11-20' }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Banco Plazo');
    expect(r.text()).toContain('Al vencimiento');
    expect(r.text()).toContain('Vence el 30 nov 2026 (en 10 días)');
    expect(r.text()).toContain('Al vencer $100,708.74 (estimado)');
    await r.unmount();
    expect(termProgress(T())).toBe(25);
  });

  it('vencimiento con la fecha del teléfono: vencida (⚠ + texto), hoy; cerradas con resultado y signo', () => {
    expect(maturityText(T(), '2026-12-02')).toEqual({ text: '⚠ Venció el 30 nov 2026: regístrala en la web', overdue: true });
    expect(maturityText(T(), '2026-11-30').text).toBe('Vence hoy');
    expect(resultText(T({ result: '-200.00' }))).toBe('↓ Pérdida −$200.00');
    expect(resultText(T({ result: '354.37' }))).toBe('↑ Rendimiento +$354.37');
    expect(termTypeLabel('DESCUENTO')).toBe('A descuento (CETES)');
    expect(termTypeLabel('NUEVO')).toBe('Inversión'); // tipo desconocido → neutro
    expect(phoneToday(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('próximos vencimientos (30 días y vencidas), del más cercano', () => {
    const items = [T({ id: 'a', maturity_date: '2027-03-01' }), T({ id: 'b', maturity_date: '2026-12-10' }), T({ id: 'c', maturity_date: '2026-11-15' }), T({ id: 'd', status: 'matured', maturity_date: '2026-11-25' })];
    expect(upcomingMaturities(items, '2026-11-20').map((i) => i.id)).toEqual(['c', 'b']);
  });

  it('niveles junto a la posición neta (solo con algo a plazo) y en el Inicio desde el resumen', () => {
    expect(liquidityNote({ term: '600.00' })).toBe('Invertido aparte: a plazo $600.00 (en el patrimonio total)'); // Fase 10b: fuera de la liquidez neta
    expect(liquidityNote({ term: '0.00' })).toBeNull();
    expect(liquidityNote(null)).toBeNull();
    const s = {
      net_position: '1000.00', debit: { total_balance: '400.00', total_investment: '0.00', accounts: [] }, credit: { deuda_a_pagar: '0', deuda_total_credito: '0', total_cashback: '0', upcoming_payments: [] },
      gastos_debito_mes: '0', monthly_growth: { current_month: null, previous_month: null }, alerts: { unread_notifications: 0 },
      liquidity: { available: '400.00', term: '600.00', term_accrued_estimate: '5.00', non_financial: '0.00' },
    } as unknown as SummaryResponse;
    expect(homeFromSummary(s).liquidity).toEqual({ available: '400.00', term: '600.00', term_accrued_estimate: '5.00' });
    expect(homeFromSummary({ ...s, liquidity: undefined }).liquidity).toBeNull(); // servidor < v1.19.0
  });

  it('avisos: el del panel y el local abren el detalle de la inversión', () => {
    expect(getNotificationRoute('term_investment_maturity', 'i1', 'term_investment')).toBe('/investments/i1');
    expect(routeForTarget({ screen: 'investment', id: 'i1' })).toBe('/investments/i1');
    expect(routeForTarget({ screen: 'investment' })).toBe('/investments');
  });
});
