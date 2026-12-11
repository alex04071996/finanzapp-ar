// @vitest-environment jsdom
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { BrokerSummary, NetWorthBreakdown, PositionDto, SummaryResponse, SyncBundleResponse } from '@finanzapp/contracts';
import { render } from '@/test/render';
import { BrokerRow, PositionRow, priceText, signedText } from '@/components/brokers/BrokerRows';
import { NetWorthCard } from '@/components/properties/NetWorthCard';
import { liquidityNote } from '@/components/investments/InvestmentRows';
import { INSTRUMENT_TYPE_LABELS } from '@/constants/categoryLabels';
import { homeFromBundle, homeFromSummary } from '@/offline/selectors';

// Fase 10b — bolsa en el móvil (solo lectura): casa de bolsa con efectivo y dividendos
// por retirar, posición con costo promedio sin redondear de más (110.319) y valor de
// mercado con la fecha del precio (sin precio = costo, marcado); el patrimonio total
// suma la bolsa y la liquidez neta ya no incluye lo invertido.

const WALMEX = { id: 'i1', ticker: 'WALMEX*', name: null, type: 'stock' as const, market: 'BMV' as const };
const PRICED: PositionDto = {
  broker_id: 'b1', instrument: WALMEX, titles: '15', avg_cost: '110.319', cost_basis: '1654.79', priced: true, market_value: '1875.00', unrealized_gain: '220.21', realized_gain: '96.14',
  last_price: { id: 'p1', instrument_id: 'i1', date: '2026-11-27', price: '125', source: 'manual' },
};
const UNPRICED: PositionDto = { ...PRICED, instrument: { ...WALMEX, id: 'i2', ticker: 'FUNO11', type: 'fibra' }, titles: '0.5', avg_cost: '50', priced: false, last_price: null, market_value: '25.00', unrealized_gain: null };
const BROKER: BrokerSummary = {
  id: 'b1', name: 'Casa A', archived: false, note: null, cash: '2741.36', positions_value: '1900.00', total: '4641.36', dividends_pending: '100.00',
  realized_gain: '96.14', unrealized_gain: '220.21', last_trade: null, last_used_at: null, has_history: true,
};

describe('bolsa (solo lectura)', () => {
  it('posición: títulos, costo promedio 110.319 y precio con fecha; sin precio = al costo', async () => {
    const r = await render(createElement(PositionRow, { p: PRICED }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('WALMEX*');
    expect(r.text()).toContain('$1,875.00');
    expect(r.text()).toContain('15 títulos · costo promedio $110.319 · plusvalía +$220.21');
    expect(r.text()).toContain('$125.00 al 27 nov 2026 (Manual)');
    await r.unmount();
    expect(priceText(UNPRICED)).toBe('Sin precio: al costo');
    expect(signedText(null)).toBe('—');
    expect(signedText('-5')).toBe('−$5.00');
  });

  it('casa de bolsa: total, efectivo y dividendos por retirar', async () => {
    const r = await render(createElement(BrokerRow, { b: BROKER }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Casa A');
    expect(r.text()).toContain('Efectivo $2,741.36 · posiciones $1,900.00 · dividendos por retirar $100.00');
  });

  it('patrimonio total: liquidez neta + bolsa (fecha del precio, al costo); sin la línea de tarjetas', async () => {
    const nw: NetWorthBreakdown = {
      total: '57716.36', available: '55000.00', term: '0.00', receivable: '0.00', properties: '0.00', loans_received: '0.00', cards: '2000.00', deposits_held: '0.00',
      liquidity_net: '53000.00', broker_cash: '2741.36', stocks: '1975.00', stocks_price_date: '2026-11-27', stocks_unpriced: 1,
    };
    const r = await render(createElement(NetWorthCard, { nw }));
    expect(r.errors).toEqual([]);
    expect(r.text()).toContain('Liquidez neta$53,000.00');
    expect(r.text()).toContain('En casas de bolsa$2,741.36');
    expect(r.text()).toContain('Acciones (al 27 nov 2026) · 1 al costo$1,975.00');
    expect(r.text()).not.toContain('Tarjetas');
    await r.unmount();
  });

  it('liquidez neta: lo invertido va aparte; el resumen y el paquete traen la bolsa', () => {
    expect(liquidityNote({ term: '0.00', brokers: '4716.36' })).toBe('Invertido aparte: bolsa $4,716.36 (en el patrimonio total)');
    expect(liquidityNote({ term: '100.00' })).toBe('Invertido aparte: a plazo $100.00 (en el patrimonio total)');
    expect(liquidityNote({ term: '0.00' })).toBeNull();
    const s = {
      net_position: '53000.00', debit: { total_balance: '55000.00', total_investment: '0.00', accounts: [] }, credit: { deuda_a_pagar: '0', deuda_total_credito: '2000.00', total_cashback: '0', upcoming_payments: [] },
      gastos_debito_mes: '0', monthly_growth: { current_month: null, previous_month: null }, alerts: { unread_notifications: 0 },
      liquidity: { available: '55000.00', term: '0.00', term_accrued_estimate: '0.00', non_financial: '0.00', net: '53000.00', brokers: '4716.36' },
    } as unknown as SummaryResponse;
    expect(homeFromSummary(s).liquidity).toMatchObject({ brokers: '4716.36' });
    expect(homeFromBundle({ summary: s } as unknown as SyncBundleResponse, '2026-11-30').net_position).toBe('53000.00');
    expect(INSTRUMENT_TYPE_LABELS.fibra).toBe('FIBRA');
  });
});
