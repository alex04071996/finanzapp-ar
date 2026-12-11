// ───────────────────── Corte mensual (periodos) ────────────────────

export type PeriodStatus = 'open' | 'closed';

export type DifferenceType =
  | 'unregistered_expense'
  | 'unregistered_deposit'
  | 'undefined';

export interface MonthlyPeriod {
  id: string;
  period_month: number;
  period_year: number;
  start_date: string;
  end_date: string | null;
  status: PeriodStatus;
  closed_at: string | null;
  // Fase 3c-4: solo en GET /debit/periods (lista): resumen de su conciliación.
  summary?: PeriodReconciliationSummary;
}

export interface PeriodReconciliationSummary {
  accounts: number; // cuentas conciliadas en el corte
  with_difference: number;
  unclassified: number; // con diferencia y sin clasificar
  total_difference: string;
}

export interface MonthlyReconciliation {
  id: string;
  period_id: string;
  account_id: string;
  account_name?: string;
  calculated_balance: string;
  reported_balance: string;
  difference: string;
  difference_type: DifferenceType | null;
  notes: string | null;
  created_at: string;
}

// La respuesta de cierre devuelve una forma SLIM del periodo (no el MonthlyPeriod
// completo). Corregido en Fase 2 al tipar el backend: el móvil solo usaba
// id/period_month/period_year.
export interface ClosePeriodPeriodSummary {
  id: string;
  period_month: number;
  period_year: number;
}

export interface ClosePeriodResponse {
  period_closed: ClosePeriodPeriodSummary;
  next_period: ClosePeriodPeriodSummary;
  reconciliation_summary: Array<{
    account_id: string;
    account_name: string;
    calculated_balance: string;
    reported_balance: string;
    difference: string;
    has_difference: boolean;
  }>;
}

// ── Requests (formato de cable: dinero como number) ──
export interface ClosePeriodRequest {
  account_balances: Array<{
    account_id: string;
    reported_balance: number;
  }>;
}

export interface ClassifyReconciliationRequest {
  difference_type: DifferenceType;
  notes?: string;
}

// Fase 3c-4 — GET /api/debit/periods/:periodId/export → .xlsx (hojas "Resumen" y
// "Corte": por cuenta calculado, reportado, diferencia, clasificación y nota).
