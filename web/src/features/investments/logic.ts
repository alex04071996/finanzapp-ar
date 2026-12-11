import type {
  QuoteTermInvestmentRequest,
  TermDayBasis,
  TermInvestment,
  TermInvestmentFields,
  TermInvestmentType,
} from '@finanzapp/contracts';
import { TERM_STATUS_LABELS, TERM_TYPE_LABELS } from '@finanzapp/labels';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — textos y validación del formulario de inversiones a plazo. Los
// cálculos (interés, ISR, precio sugerido del CETES) viven SOLO en el servidor:
// el formulario los pide a POST /investments/quote.
// ─────────────────────────────────────────────────────────────────────────

export const termTypeLabel = (t: string) => labelOf(TERM_TYPE_LABELS, t, 'Inversión');
export const termStatusLabel = (s: string) => labelOf(TERM_STATUS_LABELS, s, s);

/** Base por omisión: CETES y pagaré bancario 360; plazo fijo SOFIPO 365 (editable). */
export const DEFAULT_BASIS: Record<TermInvestmentType, TermDayBasis> = { DESCUENTO: 360, AL_VENCIMIENTO: 365 };

export const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const RATE = /^\d{1,2}(\.\d{1,4})?$/;
const INT = /^\d{1,9}$/;
const FACE = /^\d{1,10}(\.\d{1,4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const clean = (s: string) => s.replace(/,/g, '').trim();

export interface TermFormState {
  institution: string;
  name: string;
  type: TermInvestmentType;
  amount: string;
  titles: string;
  face_value: string;
  annual_rate: string;
  day_basis: TermDayBasis;
  start_date: string;
  maturity_date: string;
  source_account_id: string;
  record_outflow: boolean;
  note: string;
}

export function emptyTermForm(today: string): TermFormState {
  return {
    institution: '',
    name: '',
    type: 'AL_VENCIMIENTO',
    amount: '',
    titles: '',
    face_value: '10',
    annual_rate: '',
    day_basis: DEFAULT_BASIS.AL_VENCIMIENTO,
    start_date: today,
    maturity_date: '',
    source_account_id: '',
    record_outflow: true,
    note: '',
  };
}

export function formFromInvestment(t: TermInvestment): TermFormState {
  return {
    institution: t.institution,
    name: t.name ?? '',
    type: t.type,
    amount: t.amount,
    titles: t.titles ? String(t.titles) : '',
    face_value: t.face_value ? String(Number(t.face_value)) : '10',
    annual_rate: String(Number(t.annual_rate)),
    day_basis: t.day_basis,
    start_date: t.start_date,
    maturity_date: t.maturity_date,
    source_account_id: t.source_account.archived ? '' : t.source_account.id,
    record_outflow: t.outflow_recorded,
    note: t.note ?? '',
  };
}

export type TermFormErrors = Partial<Record<keyof TermFormState, string>>;

/** Términos del cálculo (sin institución ni cuenta): sirven para la vista previa. */
export function validateTerms(s: TermFormState, today: string, opts: { amountOptional?: boolean; skipStart?: boolean } = {}): TermFormErrors {
  const e: TermFormErrors = {};
  const amount = clean(s.amount);
  if (!(opts.amountOptional && amount === '') && (!MONEY.test(amount) || Number(amount) <= 0)) e.amount = 'Monto mayor a 0 con máximo 2 decimales';
  if (!RATE.test(clean(s.annual_rate)) || Number(clean(s.annual_rate)) >= 100) e.annual_rate = 'Tasa anual entre 0 y 99.9999 %';
  if (!opts.skipStart && (!DATE.test(s.start_date) || s.start_date > today)) e.start_date = 'Fecha de hoy o anterior';
  if (!DATE.test(s.maturity_date)) e.maturity_date = 'Indica el vencimiento';
  else if (!opts.skipStart && DATE.test(s.start_date) && s.maturity_date <= s.start_date) e.maturity_date = 'Posterior al inicio';
  if (s.type === 'DESCUENTO') {
    if (!INT.test(clean(s.titles)) || Number(clean(s.titles)) <= 0) e.titles = 'Número entero de títulos';
    if (!FACE.test(clean(s.face_value)) || Number(clean(s.face_value)) <= 0) e.face_value = 'Valor nominal mayor a 0';
    else if (!e.titles && !e.amount && amount !== '' && Number(clean(s.titles)) * Number(clean(s.face_value)) <= Number(amount)) {
      e.amount = 'El precio debe ser menor al valor nominal total';
    }
  }
  return e;
}

export function validateTermForm(s: TermFormState, today: string, editing: boolean): TermFormErrors {
  const e = validateTerms(s, today);
  if (!s.institution.trim()) e.institution = 'Indica la institución';
  if (!editing && !s.source_account_id) e.source_account_id = 'Elige la cuenta';
  return e;
}

export function quoteBody(s: TermFormState, startDate = s.start_date): QuoteTermInvestmentRequest {
  const amount = clean(s.amount);
  return {
    type: s.type,
    amount: amount === '' ? null : Number(amount),
    titles: s.type === 'DESCUENTO' ? Number(clean(s.titles)) : null,
    face_value: s.type === 'DESCUENTO' ? Number(clean(s.face_value)) : null,
    annual_rate: Number(clean(s.annual_rate)),
    day_basis: s.day_basis,
    start_date: startDate,
    maturity_date: s.maturity_date,
  };
}

export function fieldsBody(s: TermFormState): TermInvestmentFields {
  const isCetes = s.type === 'DESCUENTO';
  return {
    institution: s.institution.trim(),
    name: s.name.trim() || null,
    type: s.type,
    amount: Number(clean(s.amount)),
    titles: isCetes ? Number(clean(s.titles)) : null,
    face_value: isCetes ? Number(clean(s.face_value)) : null,
    annual_rate: Number(clean(s.annual_rate)),
    day_basis: s.day_basis,
    start_date: s.start_date,
    maturity_date: s.maturity_date,
    note: s.note.trim() || null,
  };
}

/** Días entre dos fechas YYYY-MM-DD (fin − inicio). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Avance del plazo en % (0–100), para la barra. */
export const termProgress = (t: TermInvestment) =>
  t.estimate.days_total > 0 ? Math.round((t.estimate.days_elapsed / t.estimate.days_total) * 100) : 0;

/** Reparto del monto recibido (igual que el servidor): capital que regresa y rendimiento o pérdida. */
export function splitReceived(capital: string, received: string): { capital: number; interest: number; result: number } {
  const c = Number(capital);
  const r = Number(received);
  const result = Math.round((r - c) * 100) / 100;
  return result < 0 ? { capital: r, interest: 0, result } : { capital: c, interest: result, result };
}
