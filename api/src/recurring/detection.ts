// ─────────────────────────────────────────────────────────────────────────
// Fase 12-3 — detección de recurrentes (PURO: sin BD ni reloj). Recibe los movimientos
// candidatos de los últimos 6 meses (el servicio ya quitó traspasos, pagos de tarjeta y de
// préstamo, rentas, dividendos, trabajos, inversiones, anulaciones y lo ligado a una
// recurrente) y las plantillas existentes, y devuelve las sugerencias.
//
// Regla (acordada, ARCHITECTURE §8): mismo grupo = misma dirección, misma cuenta o tarjeta y
// misma descripción normalizada; ≥ 3 apariciones; TODOS los montos dentro de ±10 % de la
// mediana; TODOS los intervalos en un rango: semanal 5–9 días, quincenal 13–17 (o fechas en
// 15 y fin de mes → «15 y último»), mensual 28–33. Además debe seguir vigente: la última
// aparición no es más vieja que dos periodos (un cargo que se dejó de pagar no se sugiere).
// ─────────────────────────────────────────────────────────────────────────

export type DetectionSource = 'debit' | 'credit';
export type DetectionDirection = 'expense' | 'income';
export type DetectedFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';

export interface DetectionRow {
  source: DetectionSource;
  id: string;
  ownerId: string; // cuenta (débito; el principal si fue un sub-apartado) o tarjeta
  direction: DetectionDirection;
  date: string; // YYYY-MM-DD
  amountCents: number; // positivo
  description: string;
  category: string | null;
}

export interface DetectedOccurrence {
  source: DetectionSource;
  id: string;
  date: string;
  amount: string;
  description: string;
}

export interface DetectedSuggestion {
  fingerprint: string; // descripción normalizada + cuenta o tarjeta + frecuencia
  source: DetectionSource;
  ownerId: string;
  direction: DetectionDirection;
  descriptionNorm: string;
  description: string; // la más reciente
  frequency: DetectedFrequency;
  amountCents: number; // mediana
  nextDate: string; // próxima fecha estimada (hoy o después)
  category: string | null; // la más frecuente (empate → la más reciente)
  occurrences: DetectedOccurrence[]; // de la más reciente a la más antigua
}

export const MIN_OCCURRENCES = 3;
export const AMOUNT_TOLERANCE = 0.1;
export const WINDOW_MONTHS = 6;

// Meses (completos y abreviados) y palabras de folio/referencia: no distinguen un comercio.
const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre',
  'ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'sept', 'oct', 'nov', 'dic',
];
const NOISE = new Set([...MONTHS, 'folio', 'ref', 'referencia', 'no', 'num', 'numero', 'aut', 'autorizacion']);

/**
 * Descripción normalizada: minúsculas, sin acentos, sin palabras con dígitos (folios,
 * referencias, fechas), sin meses ni palabras de folio, sin puntuación y con espacios colapsados.
 */
export function normalizeDescription(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((t) => t !== '' && !/\d/.test(t) && !NOISE.has(t))
    .join(' ');
}

// ── Fechas civiles como días enteros (UTC) ──
const DAY = 86_400_000;
const toDay = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / DAY;
const fromDay = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const lastDayOfMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
function addMonthsKeepDay(d: string, months: number, day: number): string {
  const y = Number(d.slice(0, 4));
  const m0 = Number(d.slice(5, 7)) - 1 + months;
  const yy = y + Math.floor(m0 / 12);
  const mm = ((m0 % 12) + 12) % 12;
  return fromDay(Date.UTC(yy, mm, Math.min(day, lastDayOfMonth(yy, mm))) / DAY);
}

/** Fecha civil `months` meses antes (mismo día o el último del mes). */
export function monthsBefore(d: string, months: number): string {
  return addMonthsKeepDay(d, -months, Number(d.slice(8, 10)));
}

// ── Montos ──
export function medianCents(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}
const cents = (c: number) => (c / 100).toFixed(2);

// ── Frecuencia ──
type Slot = '15' | 'eom' | null;
// Día 15 ± 2, o fin de mes (últimos 3 días o los 2 primeros del mes siguiente).
function semimonthlySlot(d: string): Slot {
  const y = Number(d.slice(0, 4));
  const m0 = Number(d.slice(5, 7)) - 1;
  const day = Number(d.slice(8, 10));
  if (day >= 13 && day <= 17) return '15';
  if (day >= lastDayOfMonth(y, m0) - 2 || day <= 2) return 'eom';
  return null;
}

export function classifyFrequency(dates: string[]): DetectedFrequency | null {
  const days = dates.map(toDay);
  const gaps = days.slice(1).map((d, i) => d - days[i]!);
  if (gaps.length === 0) return null;
  const all = (lo: number, hi: number) => gaps.every((g) => g >= lo && g <= hi);
  if (all(5, 9)) return 'weekly';
  const slots = dates.map(semimonthlySlot);
  const alternates = slots.every((s, i) => s !== null && (i === 0 || s !== slots[i - 1]));
  if (alternates && all(10, 20)) return 'semimonthly';
  if (all(13, 17)) return 'biweekly';
  if (all(28, 33)) return 'monthly';
  return null;
}

const PERIOD_DAYS: Record<DetectedFrequency, number> = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 31 };

function nextAfter(last: string, frequency: DetectedFrequency, dayOfMonth: number): string {
  if (frequency === 'weekly') return fromDay(toDay(last) + 7);
  if (frequency === 'biweekly') return fromDay(toDay(last) + 14);
  if (frequency === 'monthly') return addMonthsKeepDay(last, 1, dayOfMonth);
  // 15 y último: tras un 15 → fin de ese mes; tras un fin de mes → el 15 siguiente.
  const y = Number(last.slice(0, 4));
  const m0 = Number(last.slice(5, 7)) - 1;
  const day = Number(last.slice(8, 10));
  if (semimonthlySlot(last) === '15') return fromDay(Date.UTC(y, m0, lastDayOfMonth(y, m0)) / DAY);
  return fromDay(Date.UTC(y, day <= 2 ? m0 : m0 + 1, 15) / DAY);
}

/** Próxima fecha estimada a partir de la última aparición, hoy o después. */
export function nextDate(dates: string[], frequency: DetectedFrequency, today: string): string {
  const dayOfMonth = Number(dates[dates.length - 1]!.slice(8, 10));
  let d = nextAfter(dates[dates.length - 1]!, frequency, dayOfMonth);
  while (d < today) d = nextAfter(d, frequency, dayOfMonth);
  return d;
}

export const groupKey = (r: Pick<DetectionRow, 'direction' | 'source' | 'ownerId'>, norm: string) => `${r.direction}|${r.source}:${r.ownerId}|${norm}`;
/** Clave de plantilla: misma cuenta o tarjeta y misma descripción normalizada. */
export const templateKey = (source: DetectionSource, ownerId: string, norm: string) => `${source}:${ownerId}|${norm}`;
export const fingerprintOf = (norm: string, source: DetectionSource, ownerId: string, frequency: DetectedFrequency) => `${norm}|${source}:${ownerId}|${frequency}`;

/**
 * Sugerencias de los movimientos candidatos. `templates` = claves (`templateKey`) de las
 * plantillas existentes no archivadas: lo que ya coincide no se sugiere.
 */
export function detectRecurring(rows: DetectionRow[], templates: Set<string>, today: string): DetectedSuggestion[] {
  const groups = new Map<string, { norm: string; rows: DetectionRow[] }>();
  for (const r of rows) {
    if (r.amountCents <= 0 || r.date > today) continue;
    const norm = normalizeDescription(r.description);
    if (!norm) continue;
    const key = groupKey(r, norm);
    const g = groups.get(key) ?? { norm, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }

  const out: DetectedSuggestion[] = [];
  for (const { norm, rows: g } of groups.values()) {
    if (g.length < MIN_OCCURRENCES) continue;
    const first = g[0]!;
    if (templates.has(templateKey(first.source, first.ownerId, norm))) continue;
    const asc = [...g].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const median = medianCents(asc.map((r) => r.amountCents));
    if (!asc.every((r) => Math.abs(r.amountCents - median) <= median * AMOUNT_TOLERANCE)) continue;
    const dates = asc.map((r) => r.date);
    const frequency = classifyFrequency(dates);
    if (!frequency) continue;
    // Vigente: la última aparición a lo más dos periodos atrás.
    if (toDay(today) - toDay(dates[dates.length - 1]!) > 2 * PERIOD_DAYS[frequency]) continue;

    const desc = [...asc].reverse();
    const counts = new Map<string, number>();
    for (const r of desc) if (r.category) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    let category: string | null = null;
    for (const [c, n] of counts) if (category === null || n > counts.get(category)!) category = c; // orden: más reciente primero

    out.push({
      fingerprint: fingerprintOf(norm, first.source, first.ownerId, frequency),
      source: first.source,
      ownerId: first.ownerId,
      direction: first.direction,
      descriptionNorm: norm,
      description: desc[0]!.description,
      frequency,
      amountCents: median,
      nextDate: nextDate(dates, frequency, today),
      category,
      occurrences: desc.map((r) => ({ source: r.source, id: r.id, date: r.date, amount: cents(r.amountCents), description: r.description })),
    });
  }
  return out.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.fingerprint.localeCompare(b.fingerprint));
}
