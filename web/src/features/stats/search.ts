// Estado de la página Estadísticas en la URL (?month=YYYY-MM). Entrada no
// confiable: un valor inválido se descarta (→ mes en curso). El límite superior
// (no futuro) e inferior (primer mes con datos) los aplica la página.
export interface StatsSearch {
  month?: string;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseStatsSearch(raw: Record<string, unknown>): StatsSearch {
  const m = typeof raw.month === 'string' ? raw.month.trim() : '';
  return MONTH_RE.test(m) ? { month: m } : {};
}

export function addMonths(month: string, n: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Mes efectivo: el pedido, recortado a [primer mes con datos, mes en curso].
export function clampMonth(month: string | undefined, current: string, first: string | null): string {
  const m = month ?? current;
  if (m > current) return current;
  if (first && m < first) return first;
  return m;
}

// Años y meses elegibles para el selector (mes y año, sin type="month").
export function yearsBetween(first: string | null, current: string): number[] {
  const a = Number((first ?? current).slice(0, 4));
  const b = Number(current.slice(0, 4));
  return Array.from({ length: b - a + 1 }, (_, i) => b - i);
}

export function monthEnabled(year: number, mm: string, first: string | null, current: string): boolean {
  const m = `${year}-${mm}`;
  return m <= current && (!first || m >= first);
}
