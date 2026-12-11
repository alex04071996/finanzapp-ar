const MESES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

// Moneda/locale como vars de módulo: los de la instancia (instance_config, por /api/config
// o el paquete guardado) los fija setFormatConfig() en runtime. Fase 13-1: sin variables
// de build; mientras llega la config, los valores del producto.
let _locale = 'es-MX';
let _currency = 'MXN';

function buildCurrencyFmt(): Intl.NumberFormat {
  return new Intl.NumberFormat(_locale, {
    style: 'currency',
    currency: _currency,
    minimumFractionDigits: 2,
  });
}

let currencyFmt = buildCurrencyFmt();

// Reconfigura el formato de moneda en runtime (desde instance_config).
export function setFormatConfig(currency: string, locale: string): void {
  _currency = currency;
  _locale = locale;
  currencyFmt = buildCurrencyFmt();
}

export function formatCurrency(amount: string | number): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  return currencyFmt.format(Number.isFinite(n) ? n : 0);
}

// Fase 10b: precios y costo promedio (2 a 6 decimales) y títulos (hasta 6, admite fracciones).
export function formatPrice(amount: string | number): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  return new Intl.NumberFormat(_locale, { style: 'currency', currency: _currency, minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number.isFinite(n) ? n : 0);
}
export function formatQty(value: string | number): string {
  const n = typeof value === 'string' ? Number(value) : value;
  return new Intl.NumberFormat(_locale, { maximumFractionDigits: 6 }).format(Number.isFinite(n) ? n : 0);
}

// "2026-07-05" → "5 jul 2026". Se construye con componentes locales para
// evitar el corrimiento de zona horaria de new Date("YYYY-MM-DD") (UTC).
export function formatDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, (m ?? 1) - 1, d ?? 1);
  return `${date.getDate()} ${MESES[date.getMonth()]} ${date.getFullYear()}`;
}

// ISO timestamp → "13 jun 2026, 10:30"
export function formatDateTime(isoStr: string): string {
  const date = new Date(isoStr);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${MESES[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm}`;
}

// "Hoy", "Ayer", "Hace N días" o la fecha formateada.
export function formatRelativeDate(isoStr: string): string {
  const date = new Date(isoStr);
  const today = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(date)) / 86_400_000);

  if (diffDays === 0) return 'Hoy';
  if (diffDays === 1) return 'Ayer';
  if (diffDays > 1 && diffDays < 7) return `Hace ${diffDays} días`;
  return formatDate(isoStr.slice(0, 10));
}

const MESES_FULL = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// (6, 2026) → "junio 2026" (month 1-12).
export function formatMonthYear(month: number, year: number): string {
  return `${MESES_FULL[month - 1] ?? ''} ${year}`;
}

// "2026-05-16","2026-06-15" → "16 may – 15 jun" (omite año si coinciden);
// con años distintos → "16 may 2025 – 15 jun 2026".
export function formatDateRange(startStr: string, endStr: string): string {
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  const sameYear = sy === ey;
  const fmt = (d: number, m: number, y: number) =>
    sameYear ? `${d} ${MESES[m - 1]}` : `${d} ${MESES[m - 1]} ${y}`;
  return `${fmt(sd, sm, sy)} – ${fmt(ed, em, ey)}`;
}

const DIAS = [
  'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado',
];

// Fecha relativa precisa para notificaciones.
export function formatNotificationDate(isoStr: string): string {
  const date = new Date(isoStr);
  const now = new Date();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(date)) / 86_400_000);

  if (diffDays === 0) return `Hoy, ${time}`;
  if (diffDays === 1) return `Ayer, ${time}`;
  if (diffDays > 1 && diffDays < 7) return `${DIAS[date.getDay()]}, ${time}`;
  return formatDate(isoStr.slice(0, 10));
}

export function formatDaysUntil(days: number): string {
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  if (days > 0) return `En ${days} días`;
  return `Hace ${Math.abs(days)} días`;
}
