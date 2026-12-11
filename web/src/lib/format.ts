import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { configQuery } from './queries';

// Formato de montos y fechas. Moneda y locale vienen de instance_config
// (GET /api/config); mientras carga, es-MX / MXN.
export const MINUS = '−'; // signo menos tipográfico (maqueta: "−$103.26")

export interface Formatters {
  /** "$64,412.80" (negativo: "−$103.26"). */
  money: (value: number | string) => string;
  /** Signo siempre visible: "+$12.84" / "−$727.02" / "$0.00". */
  signedMoney: (value: number | string) => string;
  /** Eje compacto: "$30k", "$1.2M". */
  compact: (value: number) => string;
  /** Porcentaje con signo siempre visible: "+0.5%" / "−4.0%". */
  signedPct: (value: number) => string;
}

export function makeFormatters(locale = 'es-MX', currency = 'MXN'): Formatters {
  const nf = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = nf.formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$';
  const pf = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const toNum = (v: number | string) => (typeof v === 'number' ? v : Number(v));

  return {
    money: (v) => {
      const n = toNum(v);
      return (n < 0 ? MINUS : '') + nf.format(Math.abs(n));
    },
    signedMoney: (v) => {
      const n = toNum(v);
      return (n > 0 ? '+' : n < 0 ? MINUS : '') + nf.format(Math.abs(n));
    },
    compact: (n) => {
      const abs = Math.abs(n);
      const sign = n < 0 ? MINUS : '';
      if (abs >= 1_000_000) return `${sign}${symbol}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
      if (abs >= 1_000) return `${sign}${symbol}${(abs / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
      return `${sign}${symbol}${Math.round(abs)}`;
    },
    signedPct: (n) => (n > 0 ? '+' : n < 0 ? MINUS : '') + pf.format(Math.abs(n)) + '%',
  };
}

export function useFormatters(): Formatters {
  const { data } = useQuery(configQuery());
  return useMemo(() => makeFormatters(data?.locale, data?.currency), [data?.locale, data?.currency]);
}

// ── Fechas (valores date-only "YYYY-MM-DD"; se formatean en UTC para no correr el día) ──
const asDate = (isoDay: string) => new Date(`${isoDay}T12:00:00Z`);
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "21 nov" */
export const dayMonth = (isoDay: string) => {
  const d = asDate(isoDay);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
};
/** "nov" */
export const monthShort = (isoDay: string) => MONTHS_SHORT[asDate(isoDay).getUTCMonth()]!;
/** "octubre" (de un "YYYY-MM" o "YYYY-MM-DD") */
export const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]!;
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Mes anterior de un "YYYY-MM" / "YYYY-MM-DD" → "YYYY-MM". */
export const previousMonth = (ym: string) => {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7)) - 1;
  const d = new Date(Date.UTC(y, m - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
/** Primer día del mes siguiente, en texto: "1 de diciembre". */
export const firstOfNextMonth = (isoDay: string) => {
  const d = asDate(isoDay);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return `1 de ${MONTHS[next.getUTCMonth()]}`;
};
/** Día del mes (número) */
export const dayOfMonth = (isoDay: string) => asDate(isoDay).getUTCDate();
