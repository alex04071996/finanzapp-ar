import type { IncomeCategory, TransactionCategory } from './categories';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — INGRESOS EXTRA: clientes, trabajos, cobros esperados, cobros y
// costos ligados. La "fuente" del ingreso es su categoría de ingreso (no hay
// catálogo aparte): el cobro hereda `income_category` del trabajo.
//
// Reglas (ARCHITECTURE §4 "Ingresos extra"):
//  - Monto acordado = total a cobrar al cliente (con IVA si hay factura).
//  - Un cobro CUBRE: con desglose, subtotal + IVA (= neto + retenciones); sin
//    desglose, el neto. Por cobrar = acordado − cubierto (solo abiertos).
//  - IVA neto por pagar = IVA trasladado − IVA retenido (solo dato).
//  - Ingreso (Estadísticas) = neto − IVA neto por pagar; sin factura, el neto.
//  - Ganancia neta = Σ ingreso de sus cobros − Σ costos ligados.
//  - La app NO hace contabilidad fiscal.
// ─────────────────────────────────────────────────────────────────────────

export type JobStatus = 'open' | 'collected' | 'cancelled';
/** Filtro `status` de GET /api/jobs y /api/jobs/export (Fase 12-2: antes solo en la web). */
export type JobStatusFilter = JobStatus | 'all';

// Fase 11-2 — tipo de ingreso extra. Finanzas personales, NO sistema empresarial:
// sin inventario, comisiones, costo de ventas ni devoluciones (la mercancía es
// un gasto cuando se compra; se liga a la venta para ver la ganancia neta).
export type JobKind = 'service' | 'item';

export interface JobAccountRef {
  id: string;
  name: string;
  archived: boolean;
}

// ─────────────── Clientes ───────────────

export interface Client {
  id: string;
  name: string;
  note: string | null;
  jobs_count: number;
  open_count: number;
  receivable: string; // por cobrar de sus trabajos abiertos
  created_at: string;
}

/** GET /api/clients */
export interface ClientsResponse {
  items: Client[]; // por nombre
}

/** POST /api/clients */
export interface CreateClientRequest {
  name: string; // 1–100
  note?: string | null;
}

/** PATCH /api/clients/:id */
export interface UpdateClientRequest {
  name?: string;
  note?: string | null;
}

// ─────────────── Trabajos ───────────────

export interface JobExpectedPayment {
  id: string;
  due_date: string; // YYYY-MM-DD
  amount: string;
  remaining: string; // lo que falta de este cobro (los cubiertos se aplican del más antiguo al más reciente)
  overdue: boolean; // vencido con pendiente (trabajo abierto)
}

export interface JobPaymentBreakdown {
  subtotal: string;
  vat: string; // IVA trasladado
  isr_withheld: string; // retención de ISR
  vat_withheld: string; // retención de IVA
}

export interface JobPayment {
  id: string;
  date: string;
  account: JobAccountRef;
  net_amount: string; // neto recibido en la cuenta
  breakdown: JobPaymentBreakdown | null; // solo con factura
  covered: string; // lo que cubre del acordado
  vat_payable: string; // IVA neto por pagar (dato)
  income: string; // ingreso que cuenta en Estadísticas
  description: string;
  created_at: string;
}

/** Fase 12-1 — devolución de un trabajo o venta cobrado (salida de una cuenta). */
export interface JobRefund {
  id: string;
  date: string;
  account: JobAccountRef;
  amount: string; // lo que salió de la cuenta
  income: string; // lo que resta del ingreso (con factura: proporcional; sin factura: = amount)
  vat_info: string; // amount − income (con factura: solo un dato; sin contabilidad fiscal)
  note: string | null;
  deletable: boolean; // fuera de un corte mensual cerrado y con la cuenta activa
  created_at: string;
}

/** Fase 12-1 — 'full' = se devolvió todo lo recibido ("Devuelta"); el estado del trabajo no cambia. */
export type JobRefundState = 'none' | 'partial' | 'full';

export interface JobCost {
  id: string; // id del movimiento (fila principal)
  source: 'debit' | 'credit';
  date: string;
  description: string;
  amount: string;
  category: TransactionCategory | null;
  account: { id: string; name: string }; // cuenta o tarjeta
}

export interface Job {
  id: string;
  client: { id: string; name: string } | null;
  description: string;
  kind: JobKind; // Fase 11-2 (los anteriores: 'service')
  origin: string | null; // Fase 11-2: dónde se vendió (texto libre: "Mercado Libre", "en persona"…)
  agreed_amount: string;
  invoiced: boolean;
  income_category: IncomeCategory; // fuente
  date: string;
  status: JobStatus;
  note: string | null;
  covered: string; // Σ cubierto por los cobros
  receivable: string; // acordado − cubierto (0 si cobrado o cancelado)
  written_off: string | null; // no recuperado (solo cancelado)
  received: string; // Σ neto recibido
  income: string; // Σ ingreso (Estadísticas)
  vat_payable: string; // Σ IVA neto por pagar (dato)
  costs: string; // Σ costos ligados
  net_profit: string; // income − costs
  // Fase 12-1 (opcionales: servidores < v1.25.0 no los mandan). `income` y `net_profit` ya restan lo devuelto.
  refunded?: string; // Σ devuelto (lo que salió de las cuentas)
  refund_state?: JobRefundState;
  refundable?: string; // recibido − devuelto (solo cobrado; si no, "0.00")
  payments_count: number;
  next_expected: { due_date: string; remaining: string; overdue: boolean } | null; // próximo cobro esperado con pendiente
  expected_payments: JobExpectedPayment[]; // por fecha
  collected_at: string | null; // ISO
  cancelled_at: string | null; // ISO
  created_at: string;
}

/** GET /api/jobs/:id */
export interface JobDetail extends Job {
  payments: JobPayment[]; // del más reciente al más antiguo
  cost_items: JobCost[]; // del más reciente al más antiguo
  refunds?: JobRefund[]; // Fase 12-1: del más reciente al más antiguo
}

/**
 * GET /api/jobs?status=open|collected|cancelled|all (por omisión all)
 *   &kind=service|item &origin=<texto> (Fase 11-2; origen sin distinguir mayúsculas; `origin=` vacío = sin origen)
 */
export interface JobsResponse {
  items: Job[]; // abiertos primero; luego por fecha descendente
  totals: {
    receivable: string; // por cobrar de los abiertos (de los filtrados)
    open_count: number;
    overdue_count: number; // cobros esperados vencidos con pendiente
  };
  origins?: string[]; // Fase 11-2: orígenes usados (todos, sin filtrar), del más reciente al más antiguo
}

export interface JobExpectedPaymentInput {
  due_date: string; // YYYY-MM-DD
  amount: number; // > 0
}

/** POST /api/jobs */
export interface CreateJobRequest {
  client_id?: string | null;
  client_name?: string; // crea el cliente si no existe (ignorado si viene client_id)
  description: string; // 1–255
  kind?: JobKind; // por omisión 'service'
  origin?: string | null; // 1–60; se reutiliza la forma ya escrita (sin distinguir mayúsculas)
  agreed_amount: number; // > 0
  invoiced?: boolean; // por omisión false
  income_category?: IncomeCategory; // por omisión TRABAJO_INDEPENDIENTE (artículo: VENTA)
  date: string; // YYYY-MM-DD
  note?: string | null;
  // Σ = agreed_amount. Por omisión: uno por el total en `date`.
  expected_payments?: JobExpectedPaymentInput[];
}

/** PATCH /api/jobs/:id (solo abiertos). Con varios cobros esperados, cambiar el acordado exige mandarlos. */
export interface UpdateJobRequest {
  client_id?: string | null;
  description?: string;
  kind?: JobKind;
  origin?: string | null; // null = quitar
  agreed_amount?: number; // ≥ cubierto
  invoiced?: boolean; // no se quita si un cobro tiene desglose
  income_category?: IncomeCategory; // también cambia la categoría de sus cobros
  date?: string;
  note?: string | null;
  expected_payments?: JobExpectedPaymentInput[];
}

/** POST /api/jobs/:id/cancel — el pendiente queda como no recuperado; no se borra nada. */
export interface CancelJobRequest {
  note?: string | null;
}

export interface JobPaymentBreakdownInput {
  subtotal: number; // > 0
  vat: number; // ≥ 0 (IVA trasladado)
  isr_withheld?: number; // ≥ 0
  vat_withheld?: number; // ≥ 0
}

/**
 * POST /api/jobs/:id/payments (Idempotency-Key; también sin conexión desde el móvil).
 * Con desglose: neto = subtotal + IVA − ret. ISR − ret. IVA (al centavo). Cubierto ≤ por cobrar.
 */
export interface CreateJobPaymentRequest {
  account_id: string;
  date: string; // YYYY-MM-DD, no futura
  net_amount: number; // > 0
  breakdown?: JobPaymentBreakdownInput | null; // solo si el trabajo tiene factura
  description?: string; // por omisión "Cobro: <trabajo>"
}

/**
 * POST /api/jobs/quick-sale (Idempotency-Key; también sin conexión): registro rápido
 * de venta = trabajo + cobro en un paso. El acordado = lo que cubre el cobro → nace
 * cobrado. Sin campo de costo (la mercancía ya se registró como gasto).
 */
export interface QuickSaleRequest {
  client_id?: string | null;
  client_name?: string;
  description: string;
  kind?: JobKind; // Fase 11-2; por omisión 'service' (APK ≤ 1.19.0)
  origin?: string | null;
  account_id: string;
  date: string; // YYYY-MM-DD, no futura
  net_amount: number;
  invoiced?: boolean;
  breakdown?: JobPaymentBreakdownInput | null;
  income_category?: IncomeCategory; // por omisión según el tipo
}

/** Sección `jobs` del paquete de sync (= GET /api/jobs + GET /api/clients + detalle de los abiertos y recientes). */
export interface JobsSyncSection {
  list: JobsResponse;
  clients: ClientsResponse;
  details: Record<string, JobDetail>;
  // (Fase 11-2) los orígenes para el autocompletado van en `list.origins`.
}

/**
 * PATCH /api/movements/:source/:id/job (Fase 11-2) — liga o desliga un gasto de
 * débito o una compra con tarjeta a un trabajo/venta como costo. No mueve saldos:
 * funciona aunque el movimiento esté bloqueado (periodo o ciclo cerrado, archivada).
 */
export interface LinkMovementJobRequest {
  job_id: string | null; // null = desligar
}

export interface LinkMovementJobResponse {
  source: 'debit' | 'credit';
  id: string;
  job: { id: string; description: string; kind: JobKind } | null;
  rows_updated: number; // un gasto que drenó sub + principal son varias filas de una operación
}

/**
 * POST /api/jobs/:id/refunds (Fase 12-1; solo web). Solo un trabajo o venta COBRADO (409
 * JOB_NOT_COLLECTED); monto ≤ recibido − devuelto (400 AMOUNT_EXCEEDS_REFUNDABLE); fecha ≤ hoy y fuera de un
 * corte cerrado (409 PERIOD_CLOSED). Sale con PF1. Responde el detalle del trabajo.
 * DELETE /api/jobs/:id/refunds/:refundId — la borra y regresa el dinero (corrige borrando y registrando).
 */
export interface CreateJobRefundRequest {
  account_id: string;
  date: string; // YYYY-MM-DD
  amount: number; // > 0
  note?: string | null; // ≤ 255
}

