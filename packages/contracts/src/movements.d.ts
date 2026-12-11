// ─────────────── Feed unificado de movimientos (Fase 3b) — GET /api/movements ───────────────
import type { MovementCategory } from './categories';

export type MovementSource = 'credit' | 'debit';

// Qué es el movimiento para el usuario:
//  expense      gasto (débito) o cargo (crédito)            → resta
//  income       depósito en débito                           → suma
//  interest     rendimiento de inversión                     → suma
//  transfer     traspaso entre cuentas propias (no es gasto ni ingreso). Desde Fix H1, los traspasos
//               nuevos tienen operation_id → UN movimiento origen→destino (counterpart = destino). Los
//               históricos sin operation_id siguen como un movimiento por LADO (el modelo antiguo no los
//               enlazaba: transfer_counterpart_id es la CUENTA contraria).
//  card_payment pago de tarjeta desde débito (el gasto ya se contó al cargarlo en la tarjeta)
//  adjustment   ajuste de conciliación con el banco (Fase 3c-4, crédito): flow 'out' = cargo (sube la
//               deuda), 'in' = abono. Solo lectura (editable=false); signed_amount −cargo / +abono.
// 'loan' (Fase 9-1): desembolso, pago o abono de un préstamo; no es ingreso ni gasto (como un traspaso).
// 'refund' (Fase 12-1): devolución de una venta o trabajo cobrado (sale; resta del ingreso, no es gasto).
export type MovementKind = 'expense' | 'income' | 'interest' | 'transfer' | 'card_payment' | 'adjustment' | 'loan' | 'investment' | 'property' | 'broker' | 'refund'; // Fase 10a-1: inversión a plazo; Fase 10a-2: compra/venta de inmueble y depósitos en garantía; Fase 10b: depósito/retiro de casa de bolsa
// Dirección del dinero respecto a la cuenta/tarjeta del movimiento.
export type MovementFlow = 'in' | 'out';
export type MovementSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';

// Fix H1: una parte (fila real) de una operación de varias cuentas.
export interface MovementLeg {
  account: { id: string; name: string };
  flow: MovementFlow;
  amount: string; // magnitud real movida en esa cuenta
}

export interface MovementDto {
  // id de la transacción en su tabla de origen (único junto con `source`). En una
  // operación de varias filas (operation_id) es el id de la fila principal.
  id: string;
  operation_id: string | null; // Fix H1
  source: MovementSource;
  kind: MovementKind;
  flow: MovementFlow;
  date: string; // YYYY-MM-DD
  created_at: string; // ISO
  description: string;
  // En operaciones de varias filas: la cuenta PRINCIPAL (la de origen en un
  // traspaso). archived (Fix H1): la cuenta/tarjeta está archivada.
  account: { id: string; name: string; type: 'debit_account' | 'credit_card'; archived: boolean };
  // Cuenta contraria de un traspaso (destino si flow='out', origen si 'in'); name null si ya no existe.
  counterpart: { id: string; name: string | null } | null;
  amount: string; // magnitud, siempre positiva (Σ de las partes en una operación)
  signed_amount: string | null; // −gasto/cargo, +ingreso/interés; null en transfer y card_payment
  // Fase 7a-1: categoría efectiva. Gasto (crédito o débito) → TransactionCategory;
  // depósito → IncomeCategory; rendimiento → 'RENDIMIENTOS' (derivada); ajuste con
  // el banco por interés/comisión/IVA → 'COMISIONES_INTERESES' (derivada). null =
  // sin categoría (o no aplica: traspaso, pago de tarjeta, otro ajuste).
  category: MovementCategory | null;
  // Fase 7a-1: se le puede asignar/cambiar categoría (gasto o depósito), aunque
  // editable = false (periodo/ciclo cerrado, cuenta archivada).
  categorizable: boolean;
  installment: { total: number; remaining: number; amount: string } | null; // compra a meses
  cycle_id: string | null; // ciclo de crédito
  // Fix H1: partes reales de una operación de varias filas (vacío si es una sola
  // fila). Ej.: gasto que drena el sub-apartado y el principal → 2 partes.
  legs: MovementLeg[];
  // Fase 3c-1: cashback de una compra con tarjeta (null si no tiene o es débito).
  cashback: { percentage: string; amount: string } | null;
  // Fase 3c-1: si PATCH/DELETE del movimiento serían aceptados por las reglas
  // vigentes (débito: solo depósito/gasto, fuera de periodo cerrado, cuenta no
  // archivada; crédito: ciclo abierto y tarjeta no archivada). Con operation_id
  // la operación completa es la unidad. Un PATCH/DELETE aceptado aún puede dar
  // 409 si revertir dejaría una cuenta en negativo.
  editable: boolean;
  lock_reason: string | null; // motivo legible cuando editable = false
  // Fase 3c-2: en un pago de tarjeta (kind = card_payment), la tarjeta pagada.
  // null en pagos anteriores al enlace (credit_card_id) y en el resto de tipos.
  paid_card: { id: string; name: string } | null;
  // Fase 8a-1: creado desde una plantilla recurrente (su ocurrencia y fecha).
  recurring: { template_id: string; occurrence_id: string; description: string; due_date: string } | null;
  // Fase 10a-2: inmueble ligado (gasto, renta, compra/venta, depósito). Opcional: servidores < v1.20.0 no lo mandan.
  property?: { id: string; name: string } | null;
  // Fase 10b: casa de bolsa (depósito o retiro). Opcional: servidores < v1.21.0 no lo mandan.
  broker?: { id: string; name: string } | null;
  // Fase 11-1: trabajo ligado (cobro o costo; name = descripción del trabajo). Opcional: servidores < v1.23.0 no lo mandan.
  job?: { id: string; name: string } | null;
  // Fase 12-1 — anulación de un pago de tarjeta o un traspaso (opcionales: servidores < v1.25.0 no los mandan).
  //  reversal: 'reversed' = esta operación fue anulada; 'reversal' = esta operación ES la anulación
  //            (en un pago: kind 'card_payment', flow 'in'). operation_id y date = los de la otra operación.
  //  reversible: se aceptaría POST …/reverse; si no, reversal_block dice por qué (null si no aplica).
  reversal?: { role: MovementReversalRole; operation_id: string; date: string } | null;
  reversible?: boolean;
  reversal_block?: string | null;
}

export type MovementReversalRole = 'reversed' | 'reversal';

/**
 * POST /api/movements/debit/:id/reverse (Fase 12-1; solo web; `Idempotency-Key` opcional).
 * Anula un pago de tarjeta o un traspaso con una operación INVERSA ligada (nunca borra la original),
 * fechada hoy. Solo en el periodo abierto: corte mensual cerrado → 409 PERIOD_CLOSED; pago de un ciclo
 * ya cerrado, anterior a v1.25.0 o es una anulación → 409 NOT_REVERSIBLE; ya anulada → 409 ALREADY_REVERSED.
 */
export interface ReverseMovementResponse {
  kind: 'card_payment' | 'transfer';
  original_operation_id: string;
  reversal_operation_id: string;
  date: string; // YYYY-MM-DD (hoy)
  amount: string;
  // Pago: la deuda de la tarjeta después de anular (la de antes del pago).
  card: { id: string; name: string; deuda_ciclo_anterior: string; deuda_ciclo_actual: string; deuda_total: string } | null;
}

// Filtros de GET /api/movements y de su exportación. Todos opcionales y se combinan (AND).
export interface MovementsFilter {
  from?: string; // YYYY-MM-DD (inclusive)
  to?: string; // YYYY-MM-DD (inclusive)
  source?: MovementSource;
  account_id?: string; // cuenta de débito (incluye su sub-apartado y operaciones donde participe)
  card_id?: string; // tarjeta de crédito: sus compras y los pagos ligados a ella (Fase 3c-2)
  cycle_id?: string; // ciclo de crédito: sus compras + pagos ligados a la tarjeta dentro del periodo (Fase 3c-2)
  kind?: MovementKind[]; // repetible: kind=expense&kind=income
  category?: MovementCategory[]; // repetible
  // Fase 7a-1: true = solo gastos/depósitos sin categoría. Con `category`, se
  // combinan con OR ("Sin categoría" es una opción más del filtro).
  uncategorized?: boolean;
  q?: string; // texto en la descripción (sin distinguir mayúsculas)
  sort?: MovementSort; // por defecto date_desc
}

// Query de GET /api/movements: filtros + paginación por cursor.
export interface MovementsQuery extends MovementsFilter {
  cursor?: string; // opaco: next_cursor de la página anterior (mismo sort y filtros)
  limit?: number; // 1–100, por defecto 25
}

// Query de GET /api/movements/export (Fase 3c-1): mismos filtros, sin paginación.
// Respuesta: archivo .xlsx (Content-Disposition con el nombre). Hojas:
// "Movimientos" (una fila por movimiento, igual que el feed, + fila de totales),
// "Partes" (una fila por parte de cada operación) y "Filtros".
export type MovementsExportQuery = MovementsFilter;

// Tope de filas de la exportación. Si el filtro lo excede → 422 ExportTooLargeError.
export type MovementsExportMaxRows = 10000;

export interface ExportTooLargeError {
  statusCode: 422;
  code: 'EXPORT_TOO_LARGE';
  message: string;
  count: number; // movimientos que devuelve el filtro
  max: MovementsExportMaxRows;
}

export interface MovementsResponse {
  items: MovementDto[];
  next_cursor: string | null;
}
