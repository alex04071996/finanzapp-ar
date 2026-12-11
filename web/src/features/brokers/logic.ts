import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BrokerSummary, CreateInstrumentRequest, CreateTradeRequest, InstrumentDto, InstrumentMarket, InstrumentType, TradeSide } from '@finanzapp/contracts';
import { BROKER_CASH_KIND_LABELS, INSTRUMENT_MARKET_LABELS, INSTRUMENT_TYPE_LABELS, monthListText, PRICE_SOURCE_LABELS, TRADE_SIDE_LABELS } from '@finanzapp/labels';
import { labelOf } from '@/lib/labels';
import { configQuery } from '@/lib/queries';
import { MINUS } from '@/lib/format';
import { clean } from '@/features/investments/logic';
import { valuesOf } from '@/lib/values';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — textos, validación (espejo de los DTO) y valores por omisión de la
// bolsa. Costo promedio, ganancias y valor de mercado los calcula el servidor; el
// cliente solo repite la división propuesta del retiro para mostrarla.
// ─────────────────────────────────────────────────────────────────────────

export const INSTRUMENT_TYPES = valuesOf<InstrumentType>({ stock: true, etf: true, fibra: true, other: true });
export const MARKETS = valuesOf<InstrumentMarket>({ BMV: true, BIVA: true, SIC: true });
export const instrumentTypeLabel = (t: string) => labelOf(INSTRUMENT_TYPE_LABELS, t, 'Instrumento');
export const marketLabel = (m: string) => labelOf(INSTRUMENT_MARKET_LABELS, m, m);
export const tradeSideLabel = (s: string) => labelOf(TRADE_SIDE_LABELS, s, s);
export const priceSourceLabel = (s: string) => labelOf(PRICE_SOURCE_LABELS, s, s);
export const cashKindLabel = (k: string) => labelOf(BROKER_CASH_KIND_LABELS, k, 'Movimiento');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEC = (places: number) => new RegExp(`^\\d{1,10}(\\.\\d{1,${places}})?$`);
export const isDate = (s: string) => DATE.test(s);
export const num = (s: string) => Number(clean(s));
/** Número > 0 (o ≥ 0) con hasta `places` decimales. */
export const okNum = (s: string, places: number, allowZero = false) => DEC(places).test(clean(s)) && (allowZero || num(s) > 0);

/** Clave de pizarra como la guarda el servidor (mayúsculas, sin espacios). */
export const normTicker = (t: string) => t.replace(/\s+/g, '').toUpperCase();

/** Parte "rendimiento" propuesta: mín(retiro, dividendos pendientes). */
export function proposedYield(amount: number, pending: number): number {
  if (!(amount > 0)) return 0;
  return Math.min(amount, Math.max(pending, 0));
}

/** La casa de bolsa usada más recientemente (para los valores por omisión). */
export function lastUsedBroker(items: BrokerSummary[]): BrokerSummary | undefined {
  const active = items.filter((b) => !b.archived);
  return [...active].sort((a, b) => (b.last_used_at ?? '').localeCompare(a.last_used_at ?? ''))[0];
}

/** Costo (compra) o neto (venta) estimado del formulario, para mostrarlo antes de guardar. */
export function tradeEstimate(side: TradeSide, titles: number, price: number, commission: number, vat: number): number | null {
  if (!(titles > 0) || !(price > 0)) return null;
  const gross = titles * price;
  const fees = (commission || 0) + (vat || 0);
  return Math.round((side === 'buy' ? gross + fees : gross - fees) * 100) / 100;
}

export interface TradeFormState {
  broker_id: string;
  side: TradeSide;
  instrument_id: string; // '' = nueva clave
  ticker: string;
  instrument_type: InstrumentType;
  market: InstrumentMarket;
  date: string;
  titles: string;
  price: string;
  commission: string;
  vat: string;
  opening: boolean;
  note: string;
}
export type TradeErrors = Partial<Record<keyof TradeFormState, string>>;

export function validateTrade(s: TradeFormState, today: string): TradeErrors {
  const e: TradeErrors = {};
  if (!s.broker_id) e.broker_id = 'Elige la casa de bolsa';
  if (!s.instrument_id && !s.ticker.trim()) e.ticker = 'Escribe la clave de pizarra (p. ej. WALMEX*)';
  if (!s.instrument_id && normTicker(s.ticker).length > 30) e.ticker = 'Máximo 30 caracteres';
  if (!isDate(s.date) || s.date > today) e.date = 'Fecha de hoy o anterior';
  if (!okNum(s.titles, 6)) e.titles = 'Mayor a 0, hasta 6 decimales';
  if (!okNum(s.price, 6)) e.price = 'Mayor a 0, hasta 6 decimales';
  if (s.commission.trim() && !okNum(s.commission, 4, true)) e.commission = '0 o más, hasta 4 decimales';
  if (s.vat.trim() && !okNum(s.vat, 4, true)) e.vat = '0 o más, hasta 4 decimales';
  return e;
}

export function tradeBody(s: TradeFormState): CreateTradeRequest {
  return {
    ...(s.instrument_id ? { instrument_id: s.instrument_id } : { instrument: { ticker: normTicker(s.ticker), type: s.instrument_type, market: s.market } }),
    side: s.side,
    date: s.date,
    titles: num(s.titles),
    price: num(s.price),
    commission: s.commission.trim() ? num(s.commission) : 0,
    vat: s.vat.trim() ? num(s.vat) : 0,
    ...(s.side === 'buy' && s.opening ? { opening: true } : {}),
    note: s.note.trim() || null,
  };
}

/** Formato de precios y costo promedio: moneda con 2 a 6 decimales. Títulos: hasta 6. */
export function useQtyFormatters() {
  const { data } = useQuery(configQuery());
  return useMemo(() => makeQtyFormatters(data?.locale, data?.currency), [data?.locale, data?.currency]);
}
export function makeQtyFormatters(locale = 'es-MX', currency = 'MXN') {
  const price = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 6 });
  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  return {
    price: (v: string | number) => {
      const n = Number(v);
      return (n < 0 ? MINUS : '') + price.format(Math.abs(n));
    },
    qty: (v: string | number) => qty.format(Number(v)),
  };
}

// ─────────── Fase 10b-1: dividendos esperados de la emisora ───────────
export interface DividendConfigState {
  pays: boolean;
  months: number[]; // 1–12
  day: string; // 1–31 (15 por omisión)
  perShare: string; // MXN por título, hasta 6 decimales
}
export type DividendConfigErrors = Partial<Record<'months' | 'day' | 'perShare', string>>;

export const emptyDividendConfig = (): DividendConfigState => ({ pays: false, months: [], day: '15', perShare: '' });

export function dividendConfigOf(i?: Pick<InstrumentDto, 'pays_dividends' | 'dividend_months' | 'dividend_day' | 'dividend_per_share'>): DividendConfigState {
  if (!i) return emptyDividendConfig();
  return { pays: Boolean(i.pays_dividends), months: [...(i.dividend_months ?? [])], day: String(i.dividend_day ?? 15), perShare: i.dividend_per_share ?? '' };
}

export function validateDividendConfig(s: DividendConfigState): DividendConfigErrors {
  if (!s.pays) return {};
  const e: DividendConfigErrors = {};
  if (!s.months.length) e.months = 'Elige al menos un mes de pago';
  if (!/^\d{1,2}$/.test(s.day.trim()) || Number(s.day) < 1 || Number(s.day) > 31) e.day = 'Día del 1 al 31';
  if (!okNum(s.perShare, 6)) e.perShare = 'Mayor a 0, hasta 6 decimales';
  return e;
}

type DividendBody = Pick<CreateInstrumentRequest, 'pays_dividends' | 'dividend_months' | 'dividend_day' | 'dividend_per_share'>;
/** Campos del request (`pays_dividends: false` limpia meses y monto en el servidor). */
export function dividendConfigBody(s: DividendConfigState): DividendBody {
  if (!s.pays) return { pays_dividends: false };
  return { pays_dividends: true, dividend_months: [...s.months].sort((a, b) => a - b), dividend_day: Number(s.day), dividend_per_share: num(s.perShare) };
}

/** "Paga en mar y sep, día 15 · $2.50 por título" (null si no paga). */
export function dividendSummary(i: Pick<InstrumentDto, 'pays_dividends' | 'dividend_months' | 'dividend_day' | 'dividend_per_share'>, price: (v: string) => string): string | null {
  if (!i.pays_dividends || !i.dividend_months?.length) return null;
  return `Paga en ${monthListText(i.dividend_months)}, día ${i.dividend_day ?? 15}${i.dividend_per_share ? ` · ${price(i.dividend_per_share)} por título` : ''}`;
}

/** Clave de un dividendo esperado en la URL (entrada no confiable). */
export const EXPECTED_KEY = /^[0-9a-f-]{36}:[0-9a-f-]{36}:\d{4}-(0[1-9]|1[0-2])$/;
