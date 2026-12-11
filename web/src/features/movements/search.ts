import type {
  MovementKind,
  MovementSort,
  MovementSource,
  MovementCategory,
  MovementsFilter,
} from '@finanzapp/contracts';
import { CATEGORY_LABELS, KIND_LABELS } from '@/lib/labels';
import { valuesOf } from '@/lib/values';

// ─────────────────────────────────────────────────────────────────────────
// Estado de la página Movimientos en la URL (Fase 3c-1): recargar, compartir o
// volver conserva la vista. Todo valor desconocido se descarta (la URL es
// entrada del usuario). Los valores por omisión NO se escriben en la URL.
// ─────────────────────────────────────────────────────────────────────────

export const RANGES = ['this_month', 'prev_month', 'last_3_months', 'month', 'custom', 'all'] as const;
export type RangePreset = (typeof RANGES)[number];

export const RANGE_LABELS: Record<RangePreset, string> = {
  this_month: 'Este mes',
  prev_month: 'Mes anterior',
  last_3_months: 'Últimos 3 meses',
  month: 'Elegir mes',
  custom: 'Personalizado',
  all: 'Todo',
};

// Fase 7a-1: "Sin categoría" es una opción más del filtro de categoría (en la URL,
// category=NONE); al API va como uncategorized=true (OR con las categorías).
export const UNCATEGORIZED = 'NONE' as const;
export type CategoryFilter = MovementCategory | typeof UNCATEGORIZED;

export interface MovementsSearch {
  range?: RangePreset; // por omisión: this_month
  month?: string; // YYYY-MM (range = month)
  from?: string; // YYYY-MM-DD (range = custom)
  to?: string; // YYYY-MM-DD (range = custom)
  source?: MovementSource;
  account?: string; // id de cuenta de débito
  card?: string; // id de tarjeta
  kind?: MovementKind[];
  category?: CategoryFilter[];
  q?: string;
  sort?: MovementSort; // por omisión: date_desc
}

const SORTS = valuesOf<MovementSort>({ date_desc: true, date_asc: true, amount_desc: true, amount_asc: true });
const SOURCES = valuesOf<MovementSource>({ credit: true, debit: true });
const KINDS = Object.keys(KIND_LABELS) as MovementKind[];
const CATEGORIES = [UNCATEGORIZED, ...Object.keys(CATEGORY_LABELS)] as CategoryFilter[];
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isDate = (v: string | undefined): v is string => {
  if (!v || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return d.toISOString().slice(0, 10) === v; // fecha real (sin 31 de febrero)
};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}
function listOf<T extends string>(v: unknown, allowed: readonly T[]): T[] | undefined {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [...new Set(raw.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x)))];
  return out.length ? out : undefined;
}

// validateSearch de TanStack Router: de la URL (no confiable) a un estado válido.
export function parseMovementsSearch(raw: Record<string, unknown>): MovementsSearch {
  const range = oneOf(raw.range, RANGES);
  const s: MovementsSearch = {
    range: range === 'this_month' ? undefined : range,
    source: oneOf(raw.source, SOURCES),
    kind: listOf(raw.kind, KINDS),
    category: listOf(raw.category, CATEGORIES),
    q: str(raw.q)?.slice(0, 100),
    sort: oneOf(raw.sort, SORTS),
  };
  if (s.sort === 'date_desc') s.sort = undefined;
  if (range === 'month') {
    const m = str(raw.month);
    if (m && MONTH_RE.test(m)) s.month = m;
    else s.range = undefined; // mes inválido → este mes
  }
  if (range === 'custom') {
    const from = str(raw.from);
    const to = str(raw.to);
    if (isDate(from)) s.from = from;
    if (isDate(to)) s.to = to;
    if (s.from && s.to && s.from > s.to) [s.from, s.to] = [s.to, s.from];
  }
  const account = str(raw.account);
  const card = str(raw.card);
  // Cuenta y tarjeta son excluyentes y cada una fija su origen.
  if (account && UUID_RE.test(account) && s.source !== 'credit') s.account = account;
  else if (card && UUID_RE.test(card) && s.source !== 'debit') s.card = card;
  // Quita las claves vacías (URL limpia).
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as MovementsSearch;
}

// ── Fechas ──
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parts = (isoDay: string) => [Number(isoDay.slice(0, 4)), Number(isoDay.slice(5, 7)) - 1] as const;
const monthStart = (y: number, m: number) => ymd(new Date(Date.UTC(y, m, 1)));
const monthEnd = (y: number, m: number) => ymd(new Date(Date.UTC(y, m + 1, 0)));

// Rango [from, to] del atajo, relativo a HOY (fecha civil de la instancia).
export function rangeDates(s: MovementsSearch, today: string): { from?: string; to?: string } {
  const [y, m] = parts(today);
  switch (s.range ?? 'this_month') {
    case 'this_month':
      return { from: monthStart(y, m), to: monthEnd(y, m) };
    case 'prev_month':
      return { from: monthStart(y, m - 1), to: monthEnd(y, m - 1) };
    case 'last_3_months':
      return { from: monthStart(y, m - 2), to: monthEnd(y, m) };
    case 'month': {
      if (!s.month) return { from: monthStart(y, m), to: monthEnd(y, m) };
      const [my, mm] = parts(`${s.month}-01`);
      return { from: monthStart(my, mm), to: monthEnd(my, mm) };
    }
    case 'custom':
      return { from: s.from, to: s.to };
    case 'all':
      return {};
  }
}

// Estado de la URL → filtro del API (mismo objeto para el feed y la exportación).
export function toMovementsFilter(s: MovementsSearch, today: string): MovementsFilter {
  const f: MovementsFilter = {
    ...rangeDates(s, today),
    // Tarjeta: sus compras Y los pagos ligados a ella (estos son de débito), así
    // que no se fuerza el origen (Fase 3c-2).
    source: s.account ? 'debit' : s.card ? undefined : s.source,
    account_id: s.account,
    card_id: s.card,
    kind: s.kind,
    category: realCategories(s.category),
    uncategorized: s.category?.includes(UNCATEGORIZED) ? true : undefined,
    q: s.q,
    sort: s.sort,
  };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as MovementsFilter;
}

function realCategories(list: CategoryFilter[] | undefined): MovementCategory[] | undefined {
  const out = (list ?? []).filter((c): c is MovementCategory => c !== UNCATEGORIZED);
  return out.length ? out : undefined;
}

export function hasActiveFilters(s: MovementsSearch): boolean {
  return Boolean(s.range || s.source || s.account || s.card || s.kind || s.category || s.q);
}

// Años del selector "Elegir mes" (año en curso y los 5 anteriores).
export function monthYears(today: string): number[] {
  const y = Number(today.slice(0, 4));
  return Array.from({ length: 6 }, (_, i) => y - i);
}
