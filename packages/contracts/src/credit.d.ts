// ───────────────────────── Crédito ──────────────────────

// Categorías de GASTO (Fix A2; Fase 7a-1: también gastos de débito). El enum de
// Prisma es la fuente de verdad en BD; esta unión replica sus valores en orden.
// Ingresos: IncomeCategory (categories.d.ts).
export type TransactionCategory =
  | 'SUPERMERCADO'
  | 'RESTAURANTES_CAFES'
  | 'TRANSPORTE'
  | 'SALUD_FARMACIA'
  | 'ENTRETENIMIENTO'
  | 'SUSCRIPCIONES'
  | 'HOGAR_SERVICIOS'
  | 'ROPA_CALZADO'
  | 'TECNOLOGIA'
  | 'VIAJES'
  | 'EDUCACION'
  | 'DEPORTES_BIENESTAR'
  | 'INVERSION_AHORRO'
  | 'TRANSFERENCIA'
  | 'COMISIONES_INTERESES' // Fase 7a-1 (crédito y débito)
  | 'OTROS';

export type CycleStatus = 'open' | 'awaiting_close' | 'closed';

export interface CreditCycleSummary {
  cycle_id: string;
  end_date: string;
  payment_due: string;
  total_charged: string;
}

export interface CreditTransaction {
  id: string;
  card_id: string;
  cycle_id: string;
  amount: string;
  description: string;
  transaction_date: string;
  is_installment: boolean;
  total_installments: number | null;
  installments_remaining: number | null;
  installment_amount: string | null;
  has_cashback: boolean;
  cashback_percentage: string | null;
  cashback_amount: string | null;
  category: TransactionCategory | null;
  created_at: string;
}

export interface CreditCycle {
  id: string;
  card_id: string;
  start_date: string;
  end_date: string;
  payment_due: string;
  total_charged: string;
  total_paid: string;
  status: CycleStatus;
  closed_at: string | null;
  transactions?: CreditTransaction[];
  near_cutoff_warning?: boolean;
}

export interface NearCutoffTransaction {
  id: string;
  description: string;
  amount: string;
  transaction_date: string;
  current_cycle_id: string;
  new_cycle_id: string; // id del ciclo abierto actual (destino de reasignación)
}

// Plan a meses activo de la tarjeta (Fix M1): visible aunque el ciclo donde se
// originó la compra ya cerró, mientras queden cuotas por cargar.
export interface ActiveInstallmentPlan {
  id: string;
  description: string;
  amount: string; // monto original de la compra
  installment_amount: string; // cuota mensual
  total_installments: number;
  installments_remaining: number;
  installments_paid: number;
  cycle_id: string; // ciclo donde se originó
}

// Respuesta de GET /cards/:id/cycles/current con el modelo de ciclos (Fix B/C):
// deuda del ciclo anterior + ciclo actual, y compras near-cutoff por confirmar.
export interface CreditCycleWithBalance extends CreditCycle {
  deuda_ciclo_anterior: string;
  ciclo_anterior_id: string | null;
  ciclo_anterior_payment_due: string | null;
  deuda_ciclo_actual: string;
  deuda_total: string;
  current_cycle_id: string;
  near_cutoff_transactions: NearCutoffTransaction[];
  active_installment_plans: ActiveInstallmentPlan[];
}

// Confirmación permanente de near-cutoff (Fix I).
export interface NearCutoffAssignment {
  transaction_id: string;
  action: 'keep_previous' | 'move_to_current';
}

export interface ResolveNearCutoffResponse {
  resolved_count: number;
  deuda_ciclo_anterior: string;
  deuda_ciclo_actual: string;
  deuda_total: string;
}

export interface PaymentResponse {
  payment_type: 'previous_cycle' | 'advance' | 'split';
  amount_paid: string;
  applied_to_previous: string;
  applied_to_current: string;
  deuda_ciclo_anterior: string;
  deuda_ciclo_actual: string;
  deuda_total: string;
}

export interface CreditCard {
  id: string;
  name: string;
  cut_off_day: number;
  payment_due_day: number;
  reminder_days_before: number;
  cashback_balance: string;
  created_at: string;
  current_cycle?: CreditCycleSummary | CreditCycle | null;
  // Fix H1: tarjetas con historial se ARCHIVAN en vez de borrarse (DELETE archiva).
  archived_at: string | null;
}

export interface CashbackRedemption {
  id: string;
  card_id: string;
  amount: string;
  description: string;
  redeemed_at: string;
}

// Ajuste manual de cashback al valor real del banco (Fix R1). adjustment_amount
// puede ser negativo si el banco muestra menos que la app.
export interface CashbackAdjustmentRecord {
  id: string;
  card_id: string;
  previous_balance: string;
  new_balance: string;
  adjustment_amount: string;
  note: string | null;
  created_at: string;
}

export interface RedeemResponse {
  redeemed_amount: string;
  deuda_ciclo_anterior: string;
  deuda_ciclo_actual: string;
  deuda_total: string;
}

export interface CashbackInfo {
  cashback_balance: string;
  redemptions: CashbackRedemption[];
  adjustments: CashbackAdjustmentRecord[];
}

// ── Requests (formato de cable: dinero como number) ──
export interface CreateCardRequest {
  name: string;
  cut_off_day: number;
  payment_due_day: number;
  reminder_days_before: number;
}

export type UpdateCardRequest = Partial<CreateCardRequest>;

export interface CreateCreditTransactionRequest {
  card_id: string;
  transaction_date: string; // YYYY-MM-DD
  amount: number;
  description: string;
  is_installment: boolean;
  total_installments?: number;
  has_cashback: boolean;
  cashback_percentage?: number;
  category?: TransactionCategory;
  property_id?: string | null; // Fase 10a-2 (opcional): gasto ligado a un inmueble activo
  job_id?: string | null; // Fase 11-1 (opcional): costo ligado a un trabajo
}

// PATCH /credit/transactions/:id — edición parcial (no reenvía card_id).
export type UpdateCreditTransactionRequest = Partial<
  Omit<CreateCreditTransactionRequest, 'card_id'>
>;

export interface PaymentRequest {
  amount_paid: number;
  debit_account_id: string;
}

export interface ReconcileCashbackRequest {
  real_balance: number;
  note?: string;
}

export interface ResolveNearCutoffRequest {
  assignments: NearCutoffAssignment[];
}

// ── Fase 3c-2 — resumen por tarjeta: GET /api/credit/cards/overview?include_archived= ──
// Fuente ÚNICA de la lista de Crédito y de su Excel (GET /api/credit/cards/export):
// misma lógica que el detalle (computeCardBalances) y que el Resumen (cuotas futuras).
export interface CreditCardOverview {
  id: string;
  name: string;
  cut_off_day: number;
  payment_due_day: number;
  reminder_days_before: number;
  cashback_balance: string;
  archived_at: string | null;
  created_at: string; // Fase 6-3 (aditivo): el móvil sin conexión ordena como GET /credit/cards (por alta)
  deuda_a_pagar: string; // deuda del ciclo cerrado más reciente con saldo (= deuda_ciclo_anterior)
  deuda_ciclo_actual: string;
  deuda_total: string; // anterior + actual
  cuotas_futuras: string; // Σ cuota × (restantes − 1) de los planes a meses activos
  deuda_total_con_cuotas: string; // deuda_total + cuotas_futuras (como deuda_total_credito del Resumen)
  // Fecha límite de la deuda a pagar; si no hay, la del ciclo actual. days_until < 0 = vencida.
  proximo_pago: { date: string; days_until: number; ciclo: 'anterior' | 'actual' } | null;
  proximo_corte: { date: string; days_until: number } | null; // fin del ciclo abierto
  can_archive: boolean; // misma regla que DELETE: deuda_total = 0 (y no archivada)
}

export interface CreditOverviewResponse {
  items: CreditCardOverview[];
  totals: { deuda_a_pagar: string; deuda_total_con_cuotas: string; cashback: string }; // solo tarjetas activas
}

// Exportación a Excel (respuesta: archivo .xlsx, nombre en Content-Disposition):
//   GET /api/credit/cards/export?include_archived=          → "Tarjetas" (una fila por tarjeta + totales)
//   GET /api/credit/cards/:cardId/cycles/:cycleId/export    → estado del ciclo (cycleId = id o "current"):
//       hojas "Resumen", "Compras", "Cuotas del periodo" y "Pagos".
// Cuotas de un ciclo CERRADO: se listan solo si su reconstrucción cuadra al centavo
// con el total al cierre; si no, una sola línea con el total al cierre.

// GET /api/credit/cards/:cardId/cycles/:cycleId/installments (Fase 3c-2): cuotas de
// planes a meses cobradas en el ciclo. exact=false → la reconstrucción no cuadra al
// centavo con el total al cierre: solo se muestra `total` (charges vacío).
export interface CycleInstallmentCharge {
  transaction_id: string;
  description: string;
  purchase_date: string;
  amount: string; // monto total de la compra
  installment_amount: string;
  number: number; // cuota N…
  total_installments: number; // …de M
}
export interface CycleInstallmentsResponse {
  cycle_id: string;
  exact: boolean;
  total: string;
  charges: CycleInstallmentCharge[];
}

// ── Fase 3c-4: conciliación de la deuda real con el banco ──
// Deuda de la app = deuda_ciclo_anterior + deuda_ciclo_actual (= deuda_total de
// /cycles/current), SIN cuotas futuras. La diferencia (banco − app) se registra:
//   charge (cargo, banco > app): suma al total del ciclo abierto.
//   credit (abono, banco < app): como un pago sin dinero — primero a la deuda del
//     ciclo anterior y el resto al ciclo abierto.
// Los ajustes son inmutables: para corregir, se concilia otra vez.
export type CreditAdjustmentKind = 'charge' | 'credit';
export type CreditAdjustmentReason = 'interest' | 'fee' | 'tax' | 'bonus' | 'other';

// POST /api/credit/cards/:cardId/reconcile
//   400 si la diferencia es 0; 409 si la deuda cambió desde la vista previa
//   (expected_app_balance) o la tarjeta está archivada; 404 sin ciclo abierto.
export interface ReconcileCardRequest {
  bank_balance: number; // ≥ 0, 2 decimales
  reason: CreditAdjustmentReason;
  note?: string; // ≤ 150
  expected_app_balance: number; // deuda que vio el usuario en la vista previa
}

export interface CreditAdjustment {
  id: string;
  card_id: string;
  cycle_id: string; // ciclo abierto al conciliar
  kind: CreditAdjustmentKind;
  reason: CreditAdjustmentReason;
  amount: string; // positivo
  bank_balance: string;
  app_balance: string;
  applied_previous: string; // abono aplicado a la deuda del ciclo anterior
  applied_current: string; // cargo al ciclo abierto o abono aplicado a él
  previous_cycle_id: string | null;
  note: string | null;
  adjustment_date: string;
  created_at: string;
}

export interface ReconcileCardResponse {
  adjustment: CreditAdjustment;
  deuda_ciclo_anterior: string;
  deuda_ciclo_actual: string;
  deuda_total: string; // = bank_balance
}
// GET /api/credit/cards/:cardId/adjustments → CreditAdjustment[] (más reciente primero)
