import type { StatsIncomeKey } from './stats';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — proyección de flujo. Definiciones SOLO en el backend
// (projection/): ingresos = promedio de los 3 meses completos previos por
// categoría (rendimientos aparte); gasto variable = gasto de Estadísticas sin
// movimientos de recurrentes ni compras a meses; fijos = plantillas de gasto
// activas (fijo o promedio de 6, "estimado"); cuotas = cuota de cada plan activo
// en el mes del PAGO de cada ciclo, hasta su último cobro; aportaciones =
// plantillas de aportación activas. Libre = ingresos − variable − fijos −
// cuotas; libre después de aportaciones = libre − aportaciones. Saldo =
// disponible sin comprometer + Σ libre después de aportaciones.
// ─────────────────────────────────────────────────────────────────────────

export type ProjectionHorizon = 3 | 6 | 12;

export interface ProjectionMonth {
  month: string; // YYYY-MM
  income: string; // sin rendimientos
  income_by_category: { key: StatsIncomeKey; amount: string }[];
  yields: string; // rendimientos
  variable_expense: string;
  fixed: string; // fijos y servicios (incluye la parte estimada)
  fixed_estimated: string;
  installments: string; // cuotas a meses
  // Fase 10a-1: vencimientos de inversiones a plazo en el mes (opcional en paquetes viejos).
  maturities_interest?: string; // interés neto estimado: suma al libre
  maturities_capital?: string; // capital que regresa: suma al saldo, no al libre
  rents?: string; // Fase 10a-2: rentas esperadas de los contratos vigentes (ya incluidas en income como "Rentas")
  // Fase 11-1: pendiente de los cobros esperados de trabajos abiertos que vencen en el mes (ya incluido en
  // income por su fuente). Los vencidos antes del mes en curso no se proyectan.
  job_collections?: string;
  free: string; // libre
  contributions: string; // aportaciones a metas
  free_after: string; // libre después de aportaciones
  balance: string; // saldo proyectado al cierre del mes
  below_cushion: boolean;
}

/** Vista general: ingresos promedio (con rendimientos) − gasto total promedio (Estadísticas). */
export interface ProjectionGeneralMonth {
  month: string;
  income: string;
  expense: string;
  free: string;
  balance: string;
  below_cushion: boolean;
}

export interface ProjectionBasis {
  /** Meses completos usados para los promedios (hasta 3). */
  months: string[];
  /** true si hay 3 meses completos; si no, el promedio usa los que hay. */
  complete: boolean;
  income_avg: string; // sin rendimientos
  yields_avg: string;
  expense_avg: string; // gasto total (vista general)
  variable_avg: string;
}

export type PlanPriorityStatus = 'covered' | 'partial' | 'uncovered' | 'no_date' | 'reached';

export interface ProjectionPlanPriority {
  plan_id: string;
  name: string;
  priority: number;
  target_date: string | null;
  /** Aportación sugerida por mes (null sin fecha o ya alcanzada). */
  needed_monthly: string | null;
  /** Lo que le toca del libre mensual, en orden de prioridad. */
  allocated_monthly: string;
  status: PlanPriorityStatus;
  /** Con lo asignado, mes en que se alcanzaría (null si no se asigna nada). */
  estimated_month: string | null;
}

export interface ProjectionFixedItem {
  template_id: string;
  description: string;
  kind: 'expense' | 'contribution';
  amount: string | null; // por ocurrencia; null = variable sin historial (no suma)
  estimated: boolean;
}

export interface ProjectionInstallmentItem {
  transaction_id: string;
  description: string;
  card: string;
  monthly: string;
  first_month: string; // mes del próximo pago
  last_month: string; // mes del último pago real
}

/** GET /api/projection?horizon=3|6|12 (la sección `projection` del paquete usa horizon=3). */
export interface ProjectionResponse {
  horizon: ProjectionHorizon;
  current_month: string;
  /** false: sin ningún mes completo con datos (no se proyecta). */
  available: boolean;
  basis: ProjectionBasis;
  cushion: string; // 0 = sin colchón
  starting_balance: string; // disponible sin comprometer hoy
  /** Estimación del mes en curso (no se suma al saldo: ya está reflejado en él). */
  current: ProjectionMonth;
  months: ProjectionMonth[]; // desde el mes siguiente
  general: ProjectionGeneralMonth[];
  below_cushion_months: string[];
  priority: { free_monthly: string; plans: ProjectionPlanPriority[] };
  fixed_items: ProjectionFixedItem[];
  installment_items: ProjectionInstallmentItem[];
}

/** PUT /api/projection/settings */
export interface UpdateProjectionSettingsRequest {
  cushion: number; // ≥ 0
}

export interface ProjectionSimulationOption {
  installments: 1 | 3 | 6 | 9 | 12 | 18 | 24; // 1 = contado
  monthly: string;
  balances: string[]; // saldo proyectado por mes (alineado con `months`)
  min_balance: string;
  min_month: string;
  below_cushion_months: string[];
  /** Cuotas que caen después del horizonte (no se ven en la tabla). */
  beyond_horizon: number;
}

/** Fase 9-2: la compra a crédito en el "¿y si…?" (enganche en el mes de compra; cuotas de la tabla en su mes). */
export interface ProjectionSimulationCredit {
  down_payment: string;
  financed: string;
  payment: string;
  payments: number;
  total_paid: string;
  total_interest: string;
  total_vat: string;
  /** Lo que sale cada mes del horizonte (enganche + cuotas). */
  outflows: string[];
  balances: string[];
  min_balance: string;
  min_month: string;
  below_cushion_months: string[];
  beyond_horizon: number; // cuotas después del horizonte
}

/**
 * GET /api/projection/simulate?amount=&month=&horizon=[&plan_id=]
 *   [&credit_down=&credit_rate=&credit_term=&credit_frequency=&credit_vat=] — solo simula, no guarda nada.
 */
export interface ProjectionSimulationResponse {
  amount: string;
  month: string;
  plan: { id: string; name: string; released: string } | null; // lo apartado se libera al comprar
  months: string[];
  base_balances: string[];
  cushion: string;
  options: ProjectionSimulationOption[];
  credit?: ProjectionSimulationCredit | null; // Fase 9-2: solo si se piden los parámetros del crédito
}
