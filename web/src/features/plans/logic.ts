import type { Plan, PlanKind, PlanPace, PlanStatus } from '@finanzapp/contracts';
import { capitalize, monthName, type Formatters } from '@/lib/format';
import { dmy } from '@/lib/dates';
import { labelOf } from '@/lib/labels';

// Fase 8b-1 — textos de UI de metas (los CÁLCULOS viven en el servidor).

export const KIND_LABELS: Record<PlanKind, string> = { saving: 'Ahorro', purchase: 'Compra' };
export const STATUS_LABELS: Record<PlanStatus, string> = { active: 'Activa', done: 'Cumplida', cancelled: 'Cancelada' };
export const PACE_LABELS: Record<PlanPace, string> = { on_track: 'En curso', overdue: 'Atrasada', no_date: 'Sin fecha', reached: 'Objetivo alcanzado' };

const monthText = (ym: string) => `${capitalize(monthName(ym))} ${ym.slice(0, 4)}`;

/** Línea de "cuánto aportar": con fecha, sin fecha (a este ritmo), atrasada o alcanzada. */
export function suggestionText(p: Pick<Plan, 'suggestion' | 'target_date' | 'status'>, fmt: Formatters): string {
  const s = p.suggestion;
  if (p.status !== 'active') return '';
  switch (s.pace) {
    case 'reached':
      return 'Objetivo alcanzado: ya puedes cerrarla.';
    case 'overdue':
      return `Atrasada (fecha ${dmy(p.target_date!)}): faltan ${fmt.money(s.monthly ?? 0)}.`;
    case 'no_date':
      return s.estimated_month
        ? `Sin fecha · a este ritmo (${fmt.money(s.avg_monthly_last3 ?? 0)} al mes) la alcanzas en ${monthText(s.estimated_month)}.`
        : 'Sin fecha: define una para calcular cuánto aportar.';
    case 'on_track':
      return `Aporta ${fmt.money(s.monthly ?? 0)} al mes (${fmt.money(s.fortnightly ?? 0)} por quincena) para el ${dmy(p.target_date!)}.`;
    default:
      return labelOf(PACE_LABELS, s.pace);
  }
}

export const kindLabel = (k: string) => labelOf(KIND_LABELS, k);
export const statusLabel = (s: string) => labelOf(STATUS_LABELS, s);
