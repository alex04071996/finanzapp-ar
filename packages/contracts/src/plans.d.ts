import type { MovementSource } from './movements';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — metas de ahorro y compras planificadas. Apartados VIRTUALES: el
// dinero no se mueve; avance = Σ aportaciones (positivas o retiros). No afectan
// saldos, presupuesto, Estadísticas ni el feed. Se gestionan en la web; el
// móvil los muestra (sección `plans` del paquete de sync).
// ─────────────────────────────────────────────────────────────────────────

export type PlanKind = 'saving' | 'purchase';
export type PlanStatus = 'active' | 'done' | 'cancelled';
/** on_track: con fecha y en curso; overdue: fecha vencida con faltante; no_date: sin fecha; reached: avance ≥ objetivo. */
export type PlanPace = 'on_track' | 'overdue' | 'no_date' | 'reached';

export interface PlanSuggestion {
  pace: PlanPace;
  /** Aportación sugerida por mes y por quincena para llegar a la fecha (sin rendimientos); null sin fecha o ya alcanzado. */
  monthly: string | null;
  fortnightly: string | null;
  months_left: number | null;
  fortnights_left: number | null;
  /** Sin fecha: a este ritmo (promedio mensual de los últimos 3 meses) se alcanzaría en… (YYYY-MM); null si no hay ritmo. */
  estimated_month: string | null;
  avg_monthly_last3: string | null;
}

export interface PlanPurchaseOption {
  installments: 1 | 3 | 6 | 9 | 12 | 18 | 24; // 1 = contado
  monthly: string; // cuota (÷N, HALF_UP)
  total: string; // sin intereses = el objetivo
}

export interface Plan {
  id: string;
  kind: PlanKind;
  name: string;
  target_amount: string;
  target_date: string | null; // YYYY-MM-DD
  priority: number;
  status: PlanStatus;
  note: string | null;
  /** Σ aportaciones. */
  saved: string;
  /** max(0, objetivo − apartado). */
  remaining: string;
  /** apartado / objetivo × 100 (1 decimal). */
  pct: number;
  suggestion: PlanSuggestion;
  /** Compra cerrada: el movimiento real (null si no se vinculó o se borró). */
  movement: { source: MovementSource; id: string; description: string; amount: string; date: string } | null;
  contributions_count: number;
  recurring_template_ids: string[];
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
}

export interface PlansSummary {
  /** Saldo de débito (= total de todas las cuentas del Resumen). */
  debit_balance: string;
  /** Σ apartado de los planes ACTIVOS. */
  reserved: string;
  /** saldo − apartado (puede ser negativo). */
  available_uncommitted: string;
  /** Los planes apartan más de lo que hay en débito. */
  overcommitted: boolean;
}

/** GET /api/plans (también la sección `plans` del paquete de sync). Activos por prioridad; luego cerrados. */
export interface PlansResponse {
  items: Plan[];
  summary: PlansSummary;
}

export interface PlanContribution {
  id: string;
  date: string;
  amount: string; // con signo
  note: string | null;
  recurring: { template_id: string; occurrence_id: string } | null;
  created_at: string;
}

/** GET /api/plans/:id */
export interface PlanDetail extends Plan {
  contributions: PlanContribution[]; // de la más reciente
  purchase_options: PlanPurchaseOption[]; // contado + meses sin intereses (también en ahorro, informativo)
}

export interface CreatePlanRequest {
  kind: PlanKind;
  name: string;
  target_amount: number;
  target_date?: string | null;
  note?: string | null;
}
export type UpdatePlanRequest = Partial<Omit<CreatePlanRequest, 'kind'>>;

/** PUT /api/plans/order — ids de los planes activos en el orden deseado. */
export interface ReorderPlansRequest {
  ids: string[];
}

/** POST /api/plans/:id/contributions — amount > 0 aporta, < 0 retira (sin dejar el avance negativo). */
export interface CreatePlanContributionRequest {
  amount: number;
  date: string;
  note?: string | null;
}

/** POST /api/plans/:id/complete — en compras, opcionalmente el movimiento real (gasto de débito o compra). */
export interface CompletePlanRequest {
  movement?: { source: MovementSource; id: string } | null;
}
