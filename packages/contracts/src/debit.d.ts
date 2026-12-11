import type { IncomeCategory, MovementCategory } from './categories';
import type { TransactionCategory } from './credit';

// ───────────────────────── Débito ───────────────────────

export type AccountType = 'cash' | 'investment';

export type PaymentFrequency =
  | 'daily'
  | 'monthly'
  | 'quarterly'
  | 'four_monthly'
  | 'semi_annual';

export type DebitTxType =
  | 'deposit'
  | 'expense'
  | 'interest'
  | 'transfer_in'
  | 'transfer_out'
  | 'credit_payment'
  | 'loan_disbursement' // Fase 9-1: desembolso de un préstamo recibido (entra; no es ingreso)
  | 'loan_payment' // Fase 9-1: pago o abono a un préstamo (sale; el capital no es gasto)
  | 'loan_given' // Fase 9-2: préstamo otorgado (sale; no es gasto)
  | 'loan_collection' // Fase 9-2: cobro de un préstamo otorgado (entra; no es ingreso)
  | 'term_open' // Fase 10a-1: apertura de una inversión a plazo (sale; no es gasto)
  | 'term_close' // Fase 10a-1: regreso del capital de una inversión a plazo (entra; no es ingreso)
  | 'property_purchase' // Fase 10a-2: salida por la compra de un inmueble (no es gasto)
  | 'property_sale' // Fase 10a-2: entrada por la venta de un inmueble (no es ingreso)
  | 'security_deposit_in' // Fase 10a-2: depósito en garantía recibido (pasivo; no es ingreso)
  | 'security_deposit_out' // Fase 10a-2: depósito en garantía devuelto (no es gasto)
  | 'broker_deposit' // Fase 10b: banco → casa de bolsa (traspaso; no es gasto)
  | 'broker_withdrawal' // Fase 10b: casa de bolsa → banco, parte de capital (no es ingreso)
  | 'credit_payment_reversal' // Fase 12-1: anulación de un pago de tarjeta (entra; ni ingreso ni gasto)
  | 'job_refund'; // Fase 12-1: devolución de una venta o trabajo cobrado (sale; resta del ingreso)

export interface InvestmentConfig {
  annual_rate: string;
  payment_frequency: PaymentFrequency;
  weekdays_only: boolean;
  cap_amount: string | null;
}

export interface SubAccountSummary {
  id: string;
  current_balance: string;
  annual_rate: string | null;
}

export interface DebitAccount {
  id: string;
  name: string;
  type: AccountType;
  current_balance: string;
  is_sub_account: boolean;
  parent_id: string | null;
  created_at: string;
  updated_at: string;
  investment_config: InvestmentConfig | null;
  // Fix H1: un sub-apartado en 0 NO se borra, pero se oculta → null (igual que
  // cuando no existe). Se reutiliza al volver a cruzar el tope.
  sub_account: SubAccountSummary | null;
  total_balance: string;
  // Fix H1: cuentas con historial se ARCHIVAN en vez de borrarse (DELETE archiva).
  // Los listados las excluyen salvo ?include_archived=true.
  archived_at: string | null;
}

export interface DebitTransaction {
  id: string;
  account_id: string;
  type: DebitTxType;
  amount: string;
  description: string;
  transaction_date: string;
  created_at: string;
  // Fix H1: filas de una misma operación (retiro que drena sub + principal,
  // traspaso, depósito/interés dividido por tope) comparten operation_id.
  // En GET /debit/transactions?account_id= de una cuenta principal, las filas
  // de una operación dentro de la cuenta y su sub-apartado se devuelven UNIDAS
  // en una sola (monto total). Null en el histórico y en operaciones de una fila.
  operation_id: string | null;
  credit_card_id: string | null; // Fase 3c-2: tarjeta pagada (solo credit_payment)
  // Fase 7a-1: gasto → categoría de gasto; depósito → de ingreso; interés →
  // 'RENDIMIENTOS' (derivada); resto null. Igual en todas las partes de una operación.
  category: MovementCategory | null;
}

// GET /api/debit/accounts/overview?include_archived= (Fase 3c-3): fuente única de la
// lista de cuentas de la web y de su Excel. Cifras al momento (saldos en vivo).
export interface DebitAccountOverview {
  id: string;
  name: string;
  type: AccountType;
  archived_at: string | null;
  created_at: string;
  principal_balance: string;
  // Excedente (sub-apartado): solo si tiene saldo (Fix H1: en 0 se oculta y se reutiliza).
  // investment_config del excedente: null = no genera rendimientos.
  excedente: { id: string; balance: string; investment_config: InvestmentConfig | null } | null;
  total_balance: string; // principal + excedente
  investment_config: InvestmentConfig | null;
  interest_month: string; // rendimientos (principal + excedente) del mes en curso
  interest_prev_month: string; // … del mes anterior completo
  can_archive: boolean; // misma regla que DELETE: principal y excedente en 0 (y no archivada)
}

export interface DebitOverviewResponse {
  items: DebitAccountOverview[];
  // Solo cuentas activas.
  totals: { total_balance: string; excedentes: string; interest_month: string; interest_prev_month: string };
  month: { from: string; to: string }; // mes en curso (to = hoy)
}

// Exportación a Excel (respuesta: archivo .xlsx, nombre en Content-Disposition):
//   GET /api/debit/accounts/export?include_archived=      → "Cuentas" (una fila por cuenta + totales)
//   GET /api/debit/accounts/:id/statement/export?from&to  → estado de cuenta (principal + excedente):
//       hojas "Resumen" (saldos inicial/final con su fuente, totales por tipo y cuadre),
//       "Movimientos" (con saldo corrido) y "Conciliaciones" (ajustes del corte del periodo).
// `to` posterior a hoy se recorta a hoy (saldo final = saldo actual). 422 EXPORT_TOO_LARGE
// si el periodo supera DebitStatementMaxRows movimientos.
export interface DebitStatementQuery {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (≥ from)
}
export type DebitStatementMaxRows = 10000;

export interface TransferResponse {
  from_account: { id: string; name: string; new_balance: string };
  to_account: { id: string; name: string; new_balance: string };
  sub_account_created: boolean;
}

// ── Requests (formato de cable: dinero como number) ──
export interface CreateAccountRequest {
  name: string;
  type: AccountType;
  initial_balance?: number;
  investment_config?: {
    annual_rate: number;
    payment_frequency: PaymentFrequency;
    weekdays_only: boolean;
    cap_amount?: number;
  };
}

// PATCH /debit/accounts/:id — nombre y/o configuración de inversión del principal
// (UpdateAccountDto; todo opcional, una sola transacción). cap_amount null elimina el
// tope y solo afecta depósitos futuros. La web (3c-3) edita todo aquí; el móvil, solo el tope.
export interface UpdateAccountRequest {
  name?: string;
  investment_config?: {
    annual_rate?: number;
    payment_frequency?: PaymentFrequency;
    weekdays_only?: boolean;
    cap_amount?: number | null;
  };
}

export interface UpdateInvestmentConfigRequest {
  annual_rate?: number;
  payment_frequency?: PaymentFrequency;
  weekdays_only?: boolean;
}

export interface CreateDebitTransactionRequest {
  account_id: string;
  type: 'deposit' | 'expense';
  amount: number;
  description: string;
  transaction_date: string;
  // Fase 7a-1 (opcional): expense → TransactionCategory; deposit → IncomeCategory.
  // Otra combinación → 400 VALIDATION_ERROR.
  category?: TransactionCategory | IncomeCategory;
  // Fase 10a-2 (opcional, solo expense): gasto ligado a un inmueble activo.
  property_id?: string | null;
  // Fase 11-1 (opcional, solo expense): costo ligado a un trabajo (ingresos extra).
  job_id?: string | null;
}

// null en category = quitar la categoría (solo si el movimiento es editable; para
// uno bloqueado: PATCH /api/movements/:source/:id/category).
export interface UpdateDebitTransactionRequest {
  amount?: number;
  description?: string;
  transaction_date?: string;
  category?: TransactionCategory | IncomeCategory | null;
  property_id?: string | null; // Fase 10a-2 (solo gastos; null = desligar)
  job_id?: string | null; // Fase 11-1 (solo gastos; null = desligar)
}

export interface TransferRequest {
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transaction_date: string;
}
