import type {
  CreateCreditTransactionRequest,
  CreateDebitTransactionRequest,
  IncomeCategory,
  PaymentRequest,
  TransactionCategory,
  TransferRequest,
  UpdateCreditTransactionRequest,
  UpdateDebitTransactionRequest,
} from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Validaciones de los formularios de registro (Fase 3c-1), EQUIVALENTES a las
// de los DTO del backend (class-validator). El estado del formulario es texto;
// al enviar, el dinero se convierte a `number` (contrato: requests en number).
// El backend sigue siendo la autoridad: si algo pasa aquí y falla allá, se
// muestra el mensaje del servidor.
//   CreateDebitTransactionDto · UpdateTransactionDto (débito) · TransferDto
//   CreateTransactionDto / UpdateTransactionDto (crédito) · PaymentDto
// ─────────────────────────────────────────────────────────────────────────

export type Errors<K extends string> = Partial<Record<K, string>>;
export type Result<T, K extends string> = { ok: true; value: T } | { ok: false; errors: Errors<K> };

const MONEY_RE = /^\d+(\.\d{1,2})?$/; // @IsNumber({ maxDecimalPlaces: 2 })
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const DESCRIPTION_MAX = 255; // @MaxLength(255)

// "1,234.50" / " 1234.5 " → 1234.5. Las comas de miles se aceptan; la coma
// decimal no (locale es-MX). null si no es un número con ≤ 2 decimales.
export function parseMoney(input: string): number | null {
  const s = input.trim().replace(/,(?=\d{3}(\D|$))/g, '');
  if (!MONEY_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// @IsNumber({ maxDecimalPlaces: 2 }) + @IsPositive()
export function moneyError(input: string, label = 'El monto'): string | undefined {
  if (input.trim() === '') return `${label} es obligatorio`;
  const n = parseMoney(input);
  if (n === null) return `${label} debe ser un número con máximo 2 decimales`;
  if (n <= 0) return `${label} debe ser mayor a 0`;
  return undefined;
}

// @IsString() @IsNotEmpty() @MaxLength(255)
export function descriptionError(input: string): string | undefined {
  if (input.trim() === '') return 'La descripción es obligatoria';
  if (input.length > DESCRIPTION_MAX) return `La descripción admite máximo ${DESCRIPTION_MAX} caracteres`;
  return undefined;
}

// @Matches(/^\d{4}-\d{2}-\d{2}$/) + fecha civil real (parseCivilDateOnly del backend).
export function dateError(input: string): string | undefined {
  const m = DATE_RE.exec(input);
  if (!m) return 'Elige una fecha válida';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return 'Elige una fecha válida';
  return undefined;
}

const clean = <K extends string>(e: Errors<K>): Errors<K> =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) as Errors<K>;

// ── Débito: gasto / depósito ──
export interface DebitFormState {
  account_id: string;
  amount: string;
  description: string;
  transaction_date: string;
  // Fase 7a-1: gasto → categoría de gasto; depósito → de ingreso ('' = sin categoría).
  category: TransactionCategory | IncomeCategory | '';
}
export type DebitField = keyof DebitFormState;

export function validateDebit(
  s: DebitFormState,
  type: 'deposit' | 'expense',
): Result<CreateDebitTransactionRequest, DebitField> {
  const errors = clean<DebitField>({
    account_id: s.account_id ? undefined : 'Elige una cuenta',
    amount: moneyError(s.amount),
    description: descriptionError(s.description),
    transaction_date: dateError(s.transaction_date),
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      account_id: s.account_id,
      type,
      amount: parseMoney(s.amount)!,
      description: s.description.trim(),
      transaction_date: s.transaction_date,
      ...(s.category ? { category: s.category } : {}),
    },
  };
}

// Edición: monto, descripción, fecha y categoría (la cuenta y el tipo no cambian;
// '' = quitar la categoría → null).
export function validateDebitEdit(s: Omit<DebitFormState, 'account_id'>): Result<UpdateDebitTransactionRequest, DebitField> {
  const errors = clean<DebitField>({
    amount: moneyError(s.amount),
    description: descriptionError(s.description),
    transaction_date: dateError(s.transaction_date),
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      amount: parseMoney(s.amount)!,
      description: s.description.trim(),
      transaction_date: s.transaction_date,
      category: s.category || null,
    },
  };
}

// ── Crédito: compra con tarjeta ──
export interface CreditFormState {
  card_id: string;
  amount: string;
  description: string;
  transaction_date: string;
  is_installment: boolean;
  total_installments: string;
  has_cashback: boolean;
  cashback_percentage: string;
  category: TransactionCategory | '';
}
export type CreditField = keyof CreditFormState;

// total_installments: @ValidateIf(is_installment) @IsInt() @Min(2)
export function installmentsError(input: string): string | undefined {
  if (!/^\d+$/.test(input.trim())) return 'Indica un número entero de meses';
  if (Number(input) < 2) return 'A meses requiere al menos 2 meses';
  return undefined;
}

// cashback_percentage: @ValidateIf(has_cashback) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100)
export function cashbackError(input: string): string | undefined {
  const n = parseMoney(input);
  if (input.trim() === '' || n === null) return 'Indica un porcentaje con máximo 2 decimales';
  if (n < 0.01 || n > 100) return 'El porcentaje debe estar entre 0.01 y 100';
  return undefined;
}

function creditErrors(s: CreditFormState, withCard: boolean): Errors<CreditField> {
  return clean<CreditField>({
    card_id: withCard && !s.card_id ? 'Elige una tarjeta' : undefined,
    amount: moneyError(s.amount),
    description: descriptionError(s.description),
    transaction_date: dateError(s.transaction_date),
    total_installments: s.is_installment ? installmentsError(s.total_installments) : undefined,
    cashback_percentage: s.has_cashback ? cashbackError(s.cashback_percentage) : undefined,
  });
}

function creditBody(s: CreditFormState): Omit<CreateCreditTransactionRequest, 'card_id'> {
  return {
    amount: parseMoney(s.amount)!,
    description: s.description.trim(),
    transaction_date: s.transaction_date,
    is_installment: s.is_installment,
    ...(s.is_installment ? { total_installments: Number(s.total_installments) } : {}),
    has_cashback: s.has_cashback,
    ...(s.has_cashback ? { cashback_percentage: parseMoney(s.cashback_percentage)! } : {}),
    ...(s.category ? { category: s.category } : {}),
  };
}

export function validateCredit(s: CreditFormState): Result<CreateCreditTransactionRequest, CreditField> {
  const errors = creditErrors(s, true);
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { card_id: s.card_id, ...creditBody(s) } };
}

// Edición (PATCH): mismos campos salvo la tarjeta.
export function validateCreditEdit(s: CreditFormState): Result<UpdateCreditTransactionRequest, CreditField> {
  const errors = creditErrors(s, false);
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: creditBody(s) };
}

// ── Traspaso entre cuentas ──
export interface TransferFormState {
  from_account_id: string;
  to_account_id: string;
  amount: string;
  transaction_date: string;
}
export type TransferField = keyof TransferFormState;

export function validateTransfer(s: TransferFormState): Result<TransferRequest, TransferField> {
  const errors = clean<TransferField>({
    from_account_id: s.from_account_id ? undefined : 'Elige la cuenta de origen',
    to_account_id: !s.to_account_id
      ? 'Elige la cuenta de destino'
      : s.to_account_id === s.from_account_id
        ? 'El origen y el destino deben ser cuentas distintas'
        : undefined,
    amount: moneyError(s.amount),
    transaction_date: dateError(s.transaction_date),
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      from_account_id: s.from_account_id,
      to_account_id: s.to_account_id,
      amount: parseMoney(s.amount)!,
      transaction_date: s.transaction_date,
    },
  };
}

// ── Pago de tarjeta (mismas reglas que el modal del móvil) ──
export interface PaymentFormState {
  card_id: string;
  amount: string;
  debit_account_id: string;
}
export type PaymentField = keyof PaymentFormState;

export function validatePayment(
  s: PaymentFormState,
  deudaTotal: number | null,
  money: (n: number) => string = (n) => n.toFixed(2),
): Result<PaymentRequest, PaymentField> {
  const amountErr = moneyError(s.amount);
  const n = parseMoney(s.amount);
  const errors = clean<PaymentField>({
    card_id: s.card_id ? undefined : 'Elige una tarjeta',
    amount:
      amountErr ??
      (deudaTotal !== null && n !== null && n > deudaTotal + 1e-9
        ? `El monto no puede superar la deuda total (${money(deudaTotal)})`
        : undefined),
    debit_account_id: s.debit_account_id ? undefined : 'Elige una cuenta de débito',
  });
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { amount_paid: n!, debit_account_id: s.debit_account_id } };
}

// Monto sugerido y texto de distribución (como el móvil): deuda del ciclo
// anterior si existe; si no, la del ciclo actual (adelanto).
export function paymentSuggestion(cycle: { deuda_ciclo_anterior: string; deuda_ciclo_actual: string }): {
  amount: string;
  label: string;
  hasPrevious: boolean;
} {
  const hasPrevious = Number(cycle.deuda_ciclo_anterior) > 0;
  return {
    amount: hasPrevious ? cycle.deuda_ciclo_anterior : cycle.deuda_ciclo_actual,
    label: hasPrevious ? 'Pago del ciclo anterior' : 'Adelanto al ciclo actual',
    hasPrevious,
  };
}
