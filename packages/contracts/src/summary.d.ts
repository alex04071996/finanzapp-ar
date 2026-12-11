// ─────────────────────── Resumen ────────────────────────

import type { AccountType } from './debit';
import type { PeriodStatus } from './periods';
import type { NetWorthBreakdown } from './properties';

// Crecimiento mensual de patrimonio (Fix P1).
export type MonthlyGrowthStatus = 'real_growth' | 'interest_masked' | 'decline';
export type SnapshotSource = 'auto' | 'late' | 'reconstructed';

export interface MonthlyGrowthCurrent {
  month: string; // "YYYY-MM"
  start_balance: string;
  current_balance: string;
  variation: string;
  interest: string;
  savings_ex_interest: string;
  status: MonthlyGrowthStatus;
  source: SnapshotSource;
  // Fase 10a-1 (v1.19.0–v1.20.0): disponible + a plazo; el a plazo, aparte. Ya no se mandan.
  start_term?: string;
  current_term?: string;
  // Fase 10b: los saldos = LIQUIDEZ NETA; "movido a inversiones" = neto de traspasos a/desde
  // a plazo y bolsa del mes (capital); ahorro sin rendimientos = variación + movido − rendimientos.
  moved_to_investments?: string;
  cards_included?: boolean; // false: la foto del día 1 no guardó tarjetas → sin tarjetas (estimado)
}

export interface MonthlyGrowthPrevious {
  month: string; // "YYYY-MM"
  start_balance: string;
  end_balance: string;
  variation: string;
  interest: string;
  savings_ex_interest: string;
  status: MonthlyGrowthStatus;
  estimated: boolean;
  start_term?: string; // Fase 10a-1 (ya no se mandan)
  end_term?: string;
  moved_to_investments?: string; // Fase 10b
  cards_included?: boolean;
}

export interface MonthlyGrowth {
  current_month: MonthlyGrowthCurrent | null;
  previous_month: MonthlyGrowthPrevious | null;
}

// Base "inicio de mes" para las variaciones del dashboard (Fase 3b): el
// MonthlySnapshot del mes en curso. credit_debt_total / net_position son null
// cuando el snapshot fue reconstruido (no hay foto de deuda) → la UI muestra "—".
export interface MonthStartBase {
  month: string; // "YYYY-MM"
  debit_total: string;
  credit_debt_total: string | null;
  net_position: string | null;
  source: SnapshotSource;
}

// Calendario por tarjeta (Fase 3b, "Próximos pagos"): próximo corte (fin del
// ciclo abierto, con lo acumulado en él) y próxima fecha límite de pago (ciclo
// cerrado más reciente con deuda). Cada parte es null si no aplica.
export interface CardScheduleItem {
  card_id: string;
  card_name: string;
  cut_off: { date: string; amount: string } | null;
  payment: { date: string; amount: string; days_until_due: number } | null;
}

export interface SummaryResponse {
  snapshot_date: string;
  month_start: MonthStartBase | null; // Fase 3b
  gastos_debito_mes_anterior: string; // Fase 3b: Σ expense del mes calendario anterior completo
  credit: {
    card_schedule: CardScheduleItem[]; // Fase 3b
    total_cards: number;
    current_debt: string;
    deuda_a_pagar: string;
    deuda_total_credito: string;
    total_cashback: string;
    upcoming_payments: {
      card_id: string;
      card_name: string;
      payment_due: string;
      estimated_amount: string;
      days_until_due: number;
    }[];
    active_installment_plans: {
      count: number;
      total_remaining: string;
    };
  };
  debit: {
    // Σ current_balance de TODAS las cuentas (principales + sub-apartados): misma
    // definición que los snapshots mensuales/diarios (Fase 3b). total_balance
    // (abajo) excluye los sub-apartados de tipo cash.
    total_all_accounts: string;
    total_cash: string;
    total_investment: string;
    total_balance: string;
    accounts: {
      id: string;
      name: string;
      type: AccountType;
      balance: string;
      sub_account_balance: string | null;
      total: string;
    }[];
    current_period: {
      period_month: number;
      period_year: number;
      start_date: string;
      status: PeriodStatus;
    } | null;
  };
  // Fase 10b: = LIQUIDEZ NETA (débito + ahorro con rendimiento − deuda total de crédito). Sin a plazo,
  // bolsa, préstamos ni inmuebles (v1.19.0–v1.20.0 sumaba lo invertido a plazo).
  net_position: string;
  // Fase 10a-1: niveles de liquidez (opcional: servidores < v1.19.0 no lo mandan).
  liquidity?: {
    available: string; // = debit.total_balance
    term: string; // capital de las inversiones a plazo activas
    term_accrued_estimate: string; // devengado neto estimado a hoy (no entra en la posición neta)
    non_financial: string; // Fase 10a-2: valor vigente de los inmuebles activos
    net?: string; // Fase 10b: liquidez neta (= net_position)
    brokers?: string; // Fase 10b: efectivo en casas de bolsa + acciones a valor de mercado
  };
  // Fase 9-1: indicador junto a la posición neta (opcional: servidores < v1.17.0 no lo mandan).
  loans?: { received_outstanding: string; receivable: string };
  // Fase 11-1: por cobrar de trabajos abiertos (acordado − cubierto), aparte del de préstamos. Opcional (< v1.23.0).
  jobs?: { receivable: string; open_count: number };
  // Fase 10a-2: patrimonio total (aparte de la posición neta; opcional: servidores < v1.20.0 no lo mandan).
  net_worth?: NetWorthBreakdown;
  gastos_debito_mes: string;
  monthly_growth: MonthlyGrowth;
  alerts: {
    unread_notifications: number;
    pending_credit_reconciliations: number;
  };
}

// ─────────────── Series diarias (Fase 3b) — GET /api/summary/series ───────────────
// Ventana alineada a meses calendario: '1m' = mes en curso completo (1 → último
// día), '3m'/'6m'/'1y' = los 3/6/12 meses calendario que terminan en el actual.
// Arrays columnares alineados con `dates` (un elemento por día, sin saltos).
// Huecos = null explícito (sin dato, o días futuros); NUNCA interpolados. El
// punto de `today` es el valor EN VIVO.
export type SeriesRange = '1m' | '3m' | '6m' | '1y';
export type SeriesPointSource = SnapshotSource | 'live';

export interface SummarySeriesAccount {
  account_id: string; // cuenta principal (los sub-apartados se suman a ella)
  name: string;
  deleted: boolean; // la cuenta ya no existe (borrada antes de Fix H1; historia conservada)
  archived: boolean; // Fix H1: la cuenta está archivada (su historia sigue en la serie)
  values: (string | null)[];
}

export interface SummarySeriesResponse {
  range: SeriesRange;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (último día del mes en curso)
  today: string; // YYYY-MM-DD
  dates: string[];
  sources: (SeriesPointSource | null)[];
  accounts: SummarySeriesAccount[];
  totals: {
    debit: (string | null)[];
    credit_debt: (string | null)[];
    net_position: (string | null)[];
    debit_expenses: (string | null)[]; // Σ gastos de débito del día (exacto, de transacciones)
  };
}
