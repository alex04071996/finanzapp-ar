import type { TransactionCategory } from './credit';
import type { StatsExpenseKey } from './stats';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — presupuesto mensual. Límite por categoría de gasto + global
// opcional; "Sin categoría" ('NONE') no tiene límite propio pero cuenta para el
// global. Gasto = definición de Estadísticas (stats-sql.ts). Comprometido =
// recurrentes de gasto pendientes en lo que resta del mes (variables: promedio
// de sus últimos 6 pagos, "estimado"; sin historial: no suma).
// ─────────────────────────────────────────────────────────────────────────

export type BudgetKey = TransactionCategory | 'GLOBAL';
/** none: sin límite; ok < 80 %; near ≥ 80 %; reached ≥ 100 % (sin rebasar); over: gastado > límite. */
export type BudgetStatus = 'none' | 'ok' | 'near' | 'reached' | 'over';
export type BudgetAlertLevel = 'p80' | 'p100' | 'over';

export interface BudgetLine {
  key: BudgetKey;
  /** Límite que rige este mes (ajuste del mes o base); null = sin límite. */
  limit: string | null;
  /** 'month' si hay un ajuste para este mes; 'base' si rige el límite base. */
  limit_source: 'base' | 'month' | null;
  /** Límite base vigente en el mes (referencia al ajustar). */
  base_limit: string | null;
  spent: string;
  /** Incluye la parte estimada. */
  committed: string;
  committed_estimated: string;
  /** limit − spent (puede ser negativo); null sin límite. */
  available: string | null;
  /** spent / limit × 100 (1 decimal); null sin límite. */
  pct_used: number | null;
  /** (spent + committed) / limit × 100. */
  pct_with_committed: number | null;
  status: BudgetStatus;
}

export interface BudgetUnlimitedLine {
  key: StatsExpenseKey; // incluye 'NONE' (Sin categoría)
  spent: string;
  committed: string;
}

export interface BudgetCommittedItem {
  template_id: string;
  description: string;
  category: TransactionCategory | null;
  date: string; // YYYY-MM-DD
  /** null = variable sin historial (no suma). */
  amount: string | null;
  estimated: boolean;
}

/** GET /api/budget?month=YYYY-MM (también la sección `budget` del paquete de sync, mes en curso). */
export interface BudgetMonthResponse {
  month: string; // YYYY-MM
  current_month: string;
  /** Se pueden ajustar límites de este mes (en curso o futuro). */
  editable: boolean;
  has_limits: boolean;
  global: BudgetLine;
  /** Categorías con límite, por % usado (mayor primero). */
  categories: BudgetLine[];
  /** Categorías sin límite con gasto o comprometido (cuentan para el global). */
  unlimited: BudgetUnlimitedLine[];
  committed_items: BudgetCommittedItem[];
  /** Variables sin historial: no suman al comprometido. */
  unestimated: { template_id: string; description: string; category: TransactionCategory | null }[];
}

/** PUT /api/budget/limits — límite base; rige desde el mes en curso. null = quitar. */
export interface UpdateBudgetLimitsRequest {
  limits: { key: BudgetKey; amount: number | null }[];
}

/** PUT /api/budget/months/:month — ajuste de un mes (en curso o futuro). null = volver al base. */
export interface UpdateBudgetMonthRequest {
  overrides: { key: BudgetKey; amount: number | null }[];
}
