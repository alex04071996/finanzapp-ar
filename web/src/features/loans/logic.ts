import type { Loan, LoanFrequency, LoanKind, PrepaymentMode } from '@finanzapp/contracts';
import { labelOf } from '@/lib/labels';

// Fase 9-1 — textos y validación del formulario de préstamos (las cuentas de la
// tabla viven SOLO en el servidor: la vista previa viene de POST /loans/preview).

export const LOAN_KIND_LABELS: Record<LoanKind, string> = {
  personal: 'Personal',
  auto: 'Automotriz',
  mortgage: 'Hipotecario',
  payroll: 'De nómina',
  informal: 'Informal (familiar o conocido)',
};
export const loanKindLabel = (k: string) => labelOf(LOAN_KIND_LABELS, k, 'Préstamo');

export const LOAN_FREQUENCY_LABELS: Record<LoanFrequency, string> = {
  monthly: 'Mensual',
  semimonthly: 'Quincenal (15 y último)',
};
export const loanFrequencyLabel = (f: string) => labelOf(LOAN_FREQUENCY_LABELS, f, f);

export const PREPAYMENT_LABELS: Record<PrepaymentMode, string> = {
  reduce_term: 'Reducir plazo (misma cuota)',
  reduce_payment: 'Reducir cuota (mismo plazo)',
};

/** IVA sobre intereses por omisión: bancos sí (personal, auto, nómina); hipoteca e informal no. */
export const VAT_DEFAULT: Record<LoanKind, boolean> = { personal: true, auto: true, payroll: true, mortgage: false, informal: false };

export const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
export const clean = (s: string) => s.replace(/,/g, '').trim();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface LoanFormState {
  kind: LoanKind;
  lender: string;
  principal: string;
  annual_rate: string;
  term_payments: string;
  frequency: LoanFrequency;
  vat_on_interest: boolean;
  disbursement_date: string;
  first_payment_date: string;
  account_id: string;
  register_disbursement: boolean;
  note: string;
}

export function validateLoan(s: LoanFormState): Partial<Record<keyof LoanFormState, string>> {
  const e: Partial<Record<keyof LoanFormState, string>> = {};
  if (!s.lender.trim()) e.lender = 'Indica quién te prestó';
  if (!MONEY.test(clean(s.principal)) || Number(clean(s.principal)) <= 0) e.principal = 'Monto mayor a 0 con máximo 2 decimales';
  const rate = Number(clean(s.annual_rate));
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(clean(s.annual_rate)) || rate > 1000) e.annual_rate = 'Tasa anual entre 0 y 1000 %';
  const n = Number(s.term_payments);
  if (!/^\d{1,4}$/.test(s.term_payments.trim()) || n < 1 || n > 1200) e.term_payments = 'Entre 1 y 1200 pagos';
  if (!DATE.test(s.disbursement_date)) e.disbursement_date = 'Fecha inválida';
  if (!DATE.test(s.first_payment_date)) e.first_payment_date = 'Fecha inválida';
  else if (DATE.test(s.disbursement_date) && s.first_payment_date < s.disbursement_date) e.first_payment_date = 'No puede ser antes del desembolso';
  if (!s.account_id) e.account_id = 'Elige la cuenta';
  return e;
}

/** Avance del capital (0–100) para la barra. */
export function principalProgress(l: Pick<Loan, 'principal' | 'outstanding'>): number {
  const p = Number(l.principal);
  if (p <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((p - Number(l.outstanding)) / p) * 100)));
}

/** Fase 9-2: avance de cobro de un préstamo otorgado (0–100). */
export function collectedProgress(l: { principal: string; collected: string }): number {
  const p = Number(l.principal);
  if (p <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(l.collected) / p) * 100)));
}
