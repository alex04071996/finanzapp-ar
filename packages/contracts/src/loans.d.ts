// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — préstamos RECIBIDOS. Tasa fija, amortización francesa con CUOTA
// TOTAL fija (con IVA cuando aplica: interés + IVA = saldo × i × 1.16; capital =
// cuota − interés − IVA; la última cuota absorbe el redondeo). Pagos con el motor
// de recurrentes (siempre con confirmación). Capital, desembolso y abonos NO son
// ingreso ni gasto; interés + IVA = gasto "Comisiones e intereses". La posición
// neta NO incluye préstamos (indicador `summary.loans`).
// ─────────────────────────────────────────────────────────────────────────

export type LoanKind = 'personal' | 'auto' | 'mortgage' | 'payroll' | 'informal';
export type LoanFrequency = 'monthly' | 'semimonthly'; // quincenal = días 15 y último
export type LoanStatus = 'active' | 'paid_off';
export type PrepaymentMode = 'reduce_term' | 'reduce_payment';

export interface LoanScheduleRow {
  number: number;
  due_date: string;
  payment: string;
  principal: string;
  interest: string;
  vat: string;
  balance: string; // saldo tras el pago
  paid: boolean;
}

export interface Loan {
  id: string;
  kind: LoanKind;
  lender: string;
  principal: string;
  annual_rate: string; // % anual
  term_payments: number; // plazo original
  frequency: LoanFrequency;
  vat_on_interest: boolean;
  first_payment_date: string;
  disbursement_date: string;
  account: { id: string; name: string; archived: boolean };
  register_disbursement: boolean;
  status: LoanStatus;
  note: string | null;
  outstanding: string; // saldo pendiente (capital)
  paid_principal: string;
  paid_interest: string;
  paid_vat: string;
  payments_made: number;
  payments_left: number;
  current_payment: string | null; // cuota vigente (próxima pendiente)
  next_due: string | null;
  last_due: string | null; // fecha del último pago de la tabla vigente
  template_id: string | null;
  property_id?: string | null; // Fase 10a-2: inmueble vinculado (hipoteca). Opcional: servidores < v1.20.0 no lo mandan.
  paid_off_at: string | null;
  created_at: string;
}

export interface LoanPrepayment {
  id: string;
  date: string;
  amount: string;
  mode: PrepaymentMode;
}

export interface LoanReconciliation {
  id: string;
  date: string;
  bank_balance: string;
  app_balance: string;
  difference: string; // banco − app
  adopted: boolean;
}

export interface LoanPaymentRecord {
  id: string;
  date: string;
  amount: string;
  principal: string;
  interest: string;
  vat: string;
  number: number | null; // fila de la tabla
}

/** GET /api/loans/:id */
export interface LoanDetail extends Loan {
  schedule: LoanScheduleRow[];
  payments: LoanPaymentRecord[];
  prepayments: LoanPrepayment[];
  reconciliations: LoanReconciliation[];
}

/** GET /api/loans */
export interface LoansResponse {
  items: Loan[];
  totals: { outstanding: string; payment_this_month: string; next_due: string | null };
}

/** Sección `loans` del paquete de sync: la lista + el detalle de cada préstamo (vista sin conexión). */
export interface LoansSyncSection extends LoansResponse {
  details: LoanDetail[];
  /** Fase 9-2: préstamos otorgados (= GET /api/loans/given). Opcional: paquetes de un servidor < v1.18.0. */
  given?: LoansGivenResponse;
}

export interface CreateLoanRequest {
  kind: LoanKind;
  lender: string;
  principal: number;
  annual_rate: number;
  term_payments: number;
  frequency: LoanFrequency;
  vat_on_interest?: boolean; // por omisión: sí salvo hipoteca
  first_payment_date: string;
  disbursement_date: string;
  account_id: string;
  register_disbursement: boolean;
  note?: string | null;
}

export interface UpdateLoanRequest {
  lender?: string;
  note?: string | null;
}

/** POST /api/loans/preview — tabla sin guardar (formulario y simulador). */
export interface LoanPreviewRequest {
  principal: number;
  annual_rate: number;
  term_payments: number;
  frequency: LoanFrequency;
  vat_on_interest: boolean;
  first_payment_date: string;
}
export interface LoanPreviewResponse {
  schedule: LoanScheduleRow[];
  payment: string; // cuota fija (total)
  total_paid: string;
  total_interest: string;
  total_vat: string;
}

/** POST /api/loans/:id/prepayments — abono extra a capital. */
export interface CreateLoanPrepaymentRequest {
  amount: number;
  date: string;
  mode: PrepaymentMode;
  dry_run?: boolean; // true: devuelve la tabla resultante sin guardar
}

/** POST /api/loans/:id/reconciliations — saldo según el estado de cuenta. */
export interface CreateLoanReconciliationRequest {
  bank_balance: number;
  date: string;
  adopt: boolean; // true: el saldo del banco pasa a ser el pendiente (tabla regenerada, misma cuota)
}

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — préstamos OTORGADOS (dinero que prestaste). La salida y los cobros
// son movimientos de débito que NO son gasto ni ingreso; cancelar guarda el monto
// no recuperado (sin movimiento) y nunca se borra. "Por cobrar" = Σ pendiente de
// los activos (también en `summary.loans.receivable`).
// ─────────────────────────────────────────────────────────────────────────

export type LoanGivenStatus = 'active' | 'collected' | 'cancelled';

export interface LoanGivenCollection {
  id: string;
  date: string;
  amount: string;
  account: { id: string; name: string; archived: boolean };
}

export interface LoanGiven {
  id: string;
  borrower: string;
  principal: string;
  date: string;
  account: { id: string; name: string; archived: boolean }; // cuenta de origen
  note: string | null;
  status: LoanGivenStatus;
  collected: string; // Σ cobros
  outstanding: string; // pendiente (0 si cobrado o cancelado)
  written_off: string | null; // no recuperado (solo cancelado)
  collected_at: string | null; // ISO
  cancelled_at: string | null; // ISO
  created_at: string;
  collections: LoanGivenCollection[]; // del más reciente al más antiguo
}

/** GET /api/loans/given */
export interface LoansGivenResponse {
  items: LoanGiven[]; // activos primero
  totals: { receivable: string; active_count: number };
}

export interface CreateLoanGivenRequest {
  borrower: string;
  amount: number;
  date: string; // hoy o antes
  account_id: string;
  note?: string | null;
}
export interface UpdateLoanGivenRequest {
  borrower?: string;
  note?: string | null;
}
/** POST /api/loans/given/:id/collections — hasta el pendiente; al llegar a 0 pasa a cobrado. */
export interface CreateLoanCollectionRequest {
  amount: number;
  date: string;
  account_id?: string; // por omisión, la cuenta de origen
}
/** POST /api/loans/given/:id/collect — registra el resto como último cobro y lo cierra. */
export interface CollectLoanGivenRequest {
  date: string;
  account_id?: string;
}
/** POST /api/loans/given/:id/cancel — el pendiente queda como no recuperado (sin movimiento). */
export interface CancelLoanGivenRequest {
  note?: string | null;
}

// ── Fase 9-2 — simulador de crédito con intereses (no guarda nada; motor de la 9-1) ──
export type CreditKind = 'personal' | 'auto' | 'mortgage' | 'payroll';

export interface CreditSimulationInput {
  down_payment: number; // enganche (0 o más, menor al precio)
  annual_rate: number; // % anual
  term_payments: number;
  frequency: LoanFrequency;
  vat_on_interest: boolean;
}

/** POST /api/loans/simulate */
export interface CreditSimulationRequest extends CreditSimulationInput {
  price: number;
  first_payment_date?: string; // por omisión, el día 15 del mes siguiente
}
export interface CreditSimulationResponse {
  price: string;
  down_payment: string;
  financed: string;
  payment: string; // cuota total fija
  last_payment: string; // la última absorbe el redondeo
  payments: number;
  first_due: string;
  last_due: string;
  total_interest: string;
  total_vat: string;
  total_paid: string; // enganche + Σ cuotas
  extra_cost: string; // total pagado − precio
}
