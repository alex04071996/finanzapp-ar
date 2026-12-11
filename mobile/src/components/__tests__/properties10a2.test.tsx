// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { NetWorthBreakdown, Property, RecurringTemplate, RentalContract, SummaryResponse, SyncBundleResponse } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { NetWorthCard } from '@/components/properties/NetWorthCard';
import { depositText, PropertyRow, propertyTypeLabel } from '@/components/properties/PropertyRows';
import { categoryLabel, INCOME_CATEGORY_OPTIONS } from '@/constants/categoryLabels';
import { accountDeltaCents, parsePending } from '@/offline/pendingEffects';
import { homeFromBundle, homeFromSummary } from '@/offline/selectors';
import type { PendingOp } from '@/offline/types';

// Fase 10a-2 — inmuebles en el móvil (solo lectura): fila con valor y capital,
// depósito en garantía, patrimonio total en el resumen (también desde el paquete;
// null con un servidor < v1.20.0) y la renta: una confirmación SIN conexión es un
// depósito que suma al saldo proyectado (el mismo flujo de recurrentes).

const ACC = { id: 'a1', name: 'Nómina', archived: false };
const C = (over: Partial<RentalContract['deposit']> = {}): RentalContract => ({
  id: 'c1', property_id: 'p1', tenant: 'Ana', amount: '8000.00', payment_day: 5, account: ACC, start_date: '2026-01-01', end_date: null,
  status: 'active', ended_at: null, template_id: 't1', note: null,
  deposit: { amount: '8000.00', received_at: null, received: null, settled_at: null, returned: null, retained: null, held: '0.00', ...over },
});
const P: Property = {
  id: 'p1', name: 'Depa Centro', type: 'departamento', location: null, purchase_date: '2025-06-01', purchase_price: '1400000.00', purchase_outflow: null,
  purchase_account: null, status: 'active', sold_at: null, sale_price: null, sale_account: null, gain: null, current_value: '1500000.00',
  current_value_date: '2026-06-01', loans_outstanding: '900000.00', equity: '600000.00', active_contract: C(), deposits_held: '0.00', has_history: true, note: null, created_at: '',
};
const NW: NetWorthBreakdown = { total: '651000.00', available: '58000.00', term: '0.00', receivable: '0.00', properties: '1500000.00', loans_received: '900000.00', cards: '0.00', deposits_held: '8000.00' };

describe('inmuebles (solo lectura)', () => {
  it('fila: valor vigente, capital (avalúo − hipoteca) y renta; tipo desconocido → neutro', async () => {
    const r = await render(createElement(PropertyRow, { p: P }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Depa Centro');
    expect(r.text()).toContain('$1,500,000.00');
    expect(r.text()).toContain('Departamento · capital $600,000.00 · renta $8,000.00');
    await r.unmount();
    expect(propertyTypeLabel('bodega')).toBe('Inmueble');
  });

  it('depósito en garantía: pactado, por devolver y devuelto con lo retenido como Rentas', () => {
    expect(depositText(C())).toBe('Depósito pactado $8,000.00, sin recibir');
    expect(depositText(C({ received: '8000.00', received_at: '2026-01-02', held: '8000.00' }))).toBe('Depósito por devolver $8,000.00');
    expect(depositText(C({ received: '8000.00', settled_at: '2026-11-19', returned: '5000.00', retained: '3000.00' }))).toBe('Depósito devuelto $5,000.00 · retenido $3,000.00 (Rentas)');
  });

  it('patrimonio total: total y desglose (el depósito por devolver se resta)', async () => {
    const r = await render(createElement(NetWorthCard, { nw: NW }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Patrimonio total');
    expect(r.text()).toContain('$651,000.00');
    expect(r.text()).toContain('Inmuebles$1,500,000.00');
    expect(r.text()).toContain('Préstamos recibidos−$900,000.00');
    expect(r.text()).toContain('Depósitos por devolver−$8,000.00');
    await r.unmount();
  });

  it('el resumen trae el patrimonio total (en línea y del paquete); servidor viejo → null', () => {
    const s = {
      net_position: '58000.00', debit: { total_balance: '58000.00', total_investment: '0.00', accounts: [] }, credit: { deuda_a_pagar: '0', deuda_total_credito: '0', total_cashback: '0', upcoming_payments: [] },
      gastos_debito_mes: '0', monthly_growth: { current_month: null, previous_month: null }, alerts: { unread_notifications: 0 }, net_worth: NW,
    } as unknown as SummaryResponse;
    expect(homeFromSummary(s).net_worth).toEqual(NW);
    expect(homeFromSummary(s).net_position).toBe('58000.00'); // la posición neta no incluye inmuebles
    expect(homeFromSummary({ ...s, net_worth: undefined }).net_worth).toBeNull();
    expect(homeFromBundle({ summary: s } as unknown as SyncBundleResponse, '2026-11-20').net_worth).toEqual(NW);
  });

  it('categoría «Rentas» (de ingreso) en la copia del móvil', () => {
    expect(categoryLabel('RENTAS')).toBe('Rentas');
    expect(INCOME_CATEGORY_OPTIONS.map((o) => o.value)).toContain('RENTAS');
  });

  it('confirmar la renta SIN conexión: depósito (plantilla debit_deposit) que suma a la cuenta proyectada', () => {
    const t = { id: 't1', kind: 'debit_deposit', description: 'Renta: Depa Centro', amount: '8000.00', category: 'RENTAS', account: ACC, to_account: null, card: null, rental: { id: 'p1', name: 'Depa Centro', archived: false, contract_id: 'c1' } } as unknown as RecurringTemplate;
    const op: PendingOp = {
      id: 'k1', user_id: 'u', type: 'recurring_confirm', method: 'POST', endpoint: '/api/recurring/templates/t1/occurrences/2026-12-05/confirm',
      body: JSON.stringify({ date: '2026-12-05' }), created_at: '2026-12-05T15:00:00.000Z', status: 'pendiente', attempts: 0, last_error_code: null, last_error_message: null, last_attempt_at: null,
    };
    const p = parsePending(op, (id) => (id === 't1' ? t : undefined));
    expect(p).toMatchObject({ effect: 'debit_deposit', amountCents: 800000, accountId: 'a1', description: 'Renta: Depa Centro' });
    expect(accountDeltaCents([p], 'a1')).toBe(800000);
  });
});
