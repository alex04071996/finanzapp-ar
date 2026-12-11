// ─────────────────────────────────────────────────────────────────────────
// Zona horaria de la instancia (Fase 13-1): zona IANA de instance_config.timezone (por
// omisión America/Mexico_City), con horario de verano vía Intl. InstanceConfigService la
// fija al arrancar y al cambiarla (setAppTimeZone). Las fechas civiles (date-only) se
// codifican como medianoche UTC de esa fecha (@db.Date); los instantes son UTC.
// ─────────────────────────────────────────────────────────────────────────
export const DEFAULT_TIME_ZONE = 'America/Mexico_City';

export interface CivilDate {
  year: number;
  month: number; // 0-indexed (enero = 0)
  day: number;
}

let appTimeZone = DEFAULT_TIME_ZONE;
let formatter = makeFormatter(appTimeZone);

function makeFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** ¿Es una zona IANA que Intl conoce? */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Fija la zona de la instancia (la llama InstanceConfigService). Zona inválida → lanza. */
export function setAppTimeZone(timeZone: string): void {
  if (!isValidTimeZone(timeZone)) throw new Error(`Zona horaria inválida: ${timeZone}`);
  appTimeZone = timeZone;
  formatter = makeFormatter(timeZone);
}

export function getAppTimeZone(): string {
  return appTimeZone;
}

interface WallClock extends CivilDate {
  hour: number;
  minute: number;
  second: number;
}

// Hora civil (de pared) en la zona de la instancia para un instante.
function wallClock(instant: Date): WallClock {
  const p: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return { year: p.year!, month: p.month! - 1, day: p.day!, hour: p.hour!, minute: p.minute!, second: p.second! };
}

/** Desfase de la zona (minutos, hora civil − UTC) en ese instante; cambia con el horario de verano. */
export function zoneOffsetMinutes(instant: Date): number {
  const w = wallClock(instant);
  const asUtc = Date.UTC(w.year, w.month, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

// Partes civiles (año/mes/día) en la zona de la app para un instante (UTC).
export function toCivilDate(instant: Date): CivilDate {
  const w = wallClock(instant);
  return { year: w.year, month: w.month, day: w.day };
}

/** Minutos transcurridos del día civil (0–1439) en ese instante. */
export function civilMinutesOfDay(instant: Date): number {
  const w = wallClock(instant);
  return w.hour * 60 + w.minute;
}

/** Instante (UTC) en que empieza el día civil `day` (date-only) en la zona de la instancia. */
export function civilDayStartInstant(day: Date): Date {
  const midnightAsUtc = day.getTime();
  const first = midnightAsUtc - zoneOffsetMinutes(new Date(midnightAsUtc)) * 60_000;
  const second = midnightAsUtc - zoneOffsetMinutes(new Date(first)) * 60_000; // corrige si el desfase cambió
  return new Date(second);
}

// Partes de un valor date-only (ya codificado como medianoche UTC).
export function utcParts(dateValue: Date): CivilDate {
  return {
    year: dateValue.getUTCFullYear(),
    month: dateValue.getUTCMonth(),
    day: dateValue.getUTCDate(),
  };
}

// Último día del mes (mes 0-indexed).
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

// Valor date-only (medianoche UTC) para columnas @db.Date.
export function dateOnly(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day));
}

// Fecha civil con el día recortado al último día del mes destino.
// Normaliza meses fuera de rango (ej. month = 12 → enero del año siguiente).
export function clampedDate(year: number, month: number, day: number): Date {
  const normYear = year + Math.floor(month / 12);
  const normMonth = ((month % 12) + 12) % 12;
  const maxDay = daysInMonth(normYear, normMonth);
  return dateOnly(normYear, normMonth, Math.min(day, maxDay));
}

// Hoy (date-only) en la zona de la app.
export function civilToday(reference: Date): Date {
  const c = toCivilDate(reference);
  return dateOnly(c.year, c.month, c.day);
}

// Suma de días a una fecha date-only.
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

// Diferencia en días enteros entre dos fechas date-only (a - b).
export function diffInDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

// Parsea una fecha civil "YYYY-MM-DD" a un valor date-only (medianoche UTC).
// Lanza si el formato es inválido o la fecha no existe (ej. 2026-02-30).
export function parseCivilDateOnly(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) {
    throw new Error(`Fecha inválida (se espera YYYY-MM-DD): ${value}`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = dateOnly(year, month, day);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month ||
    d.getUTCDate() !== day
  ) {
    throw new Error(`Fecha inexistente: ${value}`);
  }
  return d;
}
