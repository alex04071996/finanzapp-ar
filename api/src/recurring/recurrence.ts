import type { RecurringEndType, RecurringFrequency } from '@prisma/client';
import { addDays, clampedDate, daysInMonth, utcParts } from '../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — fechas de una regla de recurrencia (función PURA, probada en
// recurrence.spec.ts). Fechas date-only (medianoche UTC de la fecha civil).
//  - weekly / biweekly: inicio + 7k / 14k días.
//  - semimonthly: día 15 y último día de cada mes (desde el inicio).
//  - monthly / bimonthly / every_n_months: el día del inicio cada 1 / 2 / N
//    meses; día inexistente → último día del mes (31 → 30, 28/29).
//  - yearly: mismo día y mes (29-feb → 28 en años no bisiestos).
// Fin: 'date' (inclusive) o 'count' (repeticiones de la secuencia TEÓRICA desde
// el inicio, aunque algunas no se hayan generado: decisión 8a-1).
// ─────────────────────────────────────────────────────────────────────────

export interface Rule {
  frequency: RecurringFrequency;
  intervalMonths: number | null;
  startDate: Date;
  endType: RecurringEndType;
  endDate: Date | null;
  maxOccurrences: number | null;
}

const MAX_ITERATIONS = 20_000; // defensa: semanal por 380 años

function monthStep(rule: Rule): number | null {
  switch (rule.frequency) {
    case 'monthly':
      return 1;
    case 'bimonthly':
      return 2;
    case 'every_n_months':
      return Math.max(2, rule.intervalMonths ?? 2);
    case 'yearly':
      return 12;
    default:
      return null;
  }
}

// k-ésima fecha de la secuencia teórica SIN fin (k ≥ 0), o null si no aplica.
function* rawSequence(rule: Rule): Generator<Date> {
  const start = rule.startDate;
  if (rule.frequency === 'weekly' || rule.frequency === 'biweekly') {
    const step = rule.frequency === 'weekly' ? 7 : 14;
    for (let k = 0; ; k++) yield addDays(start, k * step);
  }
  if (rule.frequency === 'semimonthly') {
    const p = utcParts(start);
    for (let k = 0; ; k++) {
      const y = p.year + Math.floor((p.month + k) / 12);
      const m = (p.month + k) % 12;
      for (const d of [clampedDate(y, m, 15), clampedDate(y, m, daysInMonth(y, m))]) {
        if (d.getTime() >= start.getTime()) yield d;
      }
    }
  }
  const step = monthStep(rule)!;
  const p = utcParts(start);
  for (let k = 0; ; k++) yield clampedDate(p.year, p.month + k * step, p.day);
}

// Secuencia con su fin aplicado.
export function* sequence(rule: Rule): Generator<Date> {
  let n = 0;
  for (const d of rawSequence(rule)) {
    if (n >= MAX_ITERATIONS) return;
    if (rule.endType === 'count' && n >= (rule.maxOccurrences ?? 0)) return;
    if (rule.endType === 'date' && rule.endDate && d.getTime() > rule.endDate.getTime()) return;
    n++;
    yield d;
  }
}

// Fechas de la regla dentro de [from, to] (inclusive), en orden.
export function datesBetween(rule: Rule, from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (const d of sequence(rule)) {
    if (d.getTime() > to.getTime()) break;
    if (d.getTime() >= from.getTime()) out.push(d);
  }
  return out;
}

// Próximas `count` fechas desde `from` (inclusive).
export function nextDates(rule: Rule, from: Date, count: number): Date[] {
  const out: Date[] = [];
  for (const d of sequence(rule)) {
    if (out.length >= count) break;
    if (d.getTime() >= from.getTime()) out.push(d);
  }
  return out;
}

// ¿La fecha pertenece a la regla?
export function isRuleDate(rule: Rule, date: Date): boolean {
  return datesBetween(rule, date, date).length === 1;
}

// Texto legible de la frecuencia ("Cada 2 meses, día 31").
export function frequencyText(rule: Rule): string {
  const day = utcParts(rule.startDate).day;
  switch (rule.frequency) {
    case 'weekly':
      return 'Cada semana';
    case 'biweekly':
      return 'Cada 2 semanas';
    case 'semimonthly':
      return 'Quincenal (día 15 y último día)';
    case 'monthly':
      return `Cada mes, día ${day}`;
    case 'bimonthly':
      return `Cada 2 meses, día ${day}`;
    case 'every_n_months':
      return `Cada ${rule.intervalMonths} meses, día ${day}`;
    case 'yearly':
      return 'Cada año';
  }
}
