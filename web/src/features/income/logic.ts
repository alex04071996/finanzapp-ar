import type { IncomeCategory, Job, JobDetail, JobKind, JobPaymentBreakdownInput, JobStatus } from '@finanzapp/contracts';
import { DEFAULT_SOURCE_BY_KIND, INCOME_CATEGORY_OPTIONS, JOB_KIND_LABELS, JOB_STATUS_LABELS } from '@finanzapp/labels';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — ingresos extra en la web: textos, validación y la VISTA PREVIA
// del desglose (las cifras guardadas las calcula el servidor; aquí solo se
// muestra al capturar). Reglas en contracts/jobs.d.ts.
// ─────────────────────────────────────────────────────────────────────────

export const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
export const clean = (s: string) => s.replace(/,/g, '').trim();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DEFAULT_SOURCE: IncomeCategory = 'TRABAJO_INDEPENDIENTE';
export const SOURCE_OPTIONS = INCOME_CATEGORY_OPTIONS;

export const jobStatusLabel = (s: JobStatus | string) => labelOf(JOB_STATUS_LABELS, s, s);

// ── Fase 11-2: tipo (servicio | artículo) y origen (texto libre con autocompletado) ──
export const jobKindLabel = (k: JobKind | string) => labelOf(JOB_KIND_LABELS, k, k);
export const KIND_OPTIONS: { value: JobKind; label: string }[] = [
  { value: 'service', label: JOB_KIND_LABELS.service },
  { value: 'item', label: JOB_KIND_LABELS.item },
];
/** Fuente por omisión del tipo (artículo → Venta; servicio → Trabajo independiente). */
export const sourceForKind = (k: JobKind): IncomeCategory => DEFAULT_SOURCE_BY_KIND[k];
/** Origen como se manda: recortado, espacios colapsados, ≤ 60; vacío = sin origen (null). */
export function originBody(v: string): string | null {
  const o = v.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return o || null;
}

/** Filtros de la lista en la URL (entrada no confiable): `kind` y `origin` ('' = sin origen). */
export interface IncomeFilters {
  kind?: JobKind;
  origin?: string;
}
export function parseIncomeFilters(raw: Record<string, unknown>): IncomeFilters {
  const out: IncomeFilters = {};
  if (raw.kind === 'service' || raw.kind === 'item') out.kind = raw.kind;
  if (typeof raw.origin === 'string' && raw.origin.length <= 60) out.origin = raw.origin;
  return out;
}

/** Centavos enteros (evita errores de punto flotante al sumar montos de 2 decimales). */
const toCents = (s: string) => Math.round(Number(clean(s || '0')) * 100);
const fromCents = (c: number) => (c / 100).toFixed(2);

export interface BreakdownState {
  subtotal: string;
  vat: string;
  isr: string;
  vatWithheld: string;
}
export const emptyBreakdown = (): BreakdownState => ({ subtotal: '', vat: '', isr: '', vatWithheld: '' });

/** IVA del 16 % sobre el subtotal (sugerencia; se puede corregir). */
export const suggestVat = (subtotal: string) => (MONEY.test(clean(subtotal)) ? fromCents(Math.round(toCents(subtotal) * 0.16)) : '');

/** Vista previa: neto = subtotal + IVA − retenciones; IVA neto por pagar; ingreso; cubierto. */
export function breakdownPreview(b: BreakdownState): { net: string; vatPayable: string; income: string; covered: string } | null {
  if (!MONEY.test(clean(b.subtotal)) || !MONEY.test(clean(b.vat || '0'))) return null;
  for (const v of [b.isr, b.vatWithheld]) if (v && !MONEY.test(clean(v))) return null;
  const net = toCents(b.subtotal) + toCents(b.vat) - toCents(b.isr) - toCents(b.vatWithheld);
  const vatPayable = toCents(b.vat) - toCents(b.vatWithheld);
  return { net: fromCents(net), vatPayable: fromCents(vatPayable), income: fromCents(net - vatPayable), covered: fromCents(toCents(b.subtotal) + toCents(b.vat)) };
}

export function breakdownBody(b: BreakdownState): JobPaymentBreakdownInput {
  return { subtotal: Number(clean(b.subtotal)), vat: Number(clean(b.vat || '0')), isr_withheld: Number(clean(b.isr || '0')), vat_withheld: Number(clean(b.vatWithheld || '0')) };
}

export interface PaymentFormState {
  net: string;
  date: string;
  accountId: string;
  withBreakdown: boolean;
  breakdown: BreakdownState;
}

/** Validación del cobro (el servidor vuelve a validar: desglose al centavo y ≤ por cobrar). */
export function validatePayment(s: PaymentFormState, today: string, receivable?: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (s.withBreakdown) {
    const p = breakdownPreview(s.breakdown);
    if (!p || Number(p.net) <= 0 || Number(clean(s.breakdown.subtotal)) <= 0) e.breakdown = 'Subtotal mayor a 0; IVA y retenciones con máximo 2 decimales';
    else if (receivable !== undefined && toCents(p.covered) > toCents(receivable)) e.breakdown = `Cubre ${p.covered} y lo pendiente es ${receivable}`;
  } else if (!MONEY.test(clean(s.net)) || Number(clean(s.net)) <= 0) e.net = 'Monto mayor a 0 con máximo 2 decimales';
  else if (receivable !== undefined && toCents(s.net) > toCents(receivable)) e.net = `Hasta lo pendiente (${receivable})`;
  if (!DATE.test(s.date) || s.date > today) e.date = 'Fecha de hoy o anterior';
  if (!s.accountId) e.account = 'Elige la cuenta';
  return e;
}

/** Neto que se manda: con desglose, el calculado. */
export const paymentNet = (s: PaymentFormState) => (s.withBreakdown ? Number(breakdownPreview(s.breakdown)?.net ?? 0) : Number(clean(s.net)));

export interface ExpectedRow {
  date: string;
  amount: string;
}

export interface JobFormState {
  description: string;
  kind: JobKind;
  origin: string;
  clientId: string; // '' = sin cliente; '__new__' = nuevo con `clientName`
  clientName: string;
  agreed: string;
  invoiced: boolean;
  source: IncomeCategory;
  date: string;
  note: string;
  expected: ExpectedRow[]; // vacío = uno por el total en la fecha del trabajo
}

export function validateJob(s: JobFormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (!s.description.trim()) e.description = 'Describe el trabajo';
  if (s.clientId === NEW_CLIENT && !s.clientName.trim()) e.client = 'Escribe el nombre del cliente';
  if (!MONEY.test(clean(s.agreed)) || Number(clean(s.agreed)) <= 0) e.agreed = 'Monto mayor a 0 con máximo 2 decimales';
  if (!DATE.test(s.date)) e.date = 'Fecha inválida';
  if (s.expected.length) {
    if (s.expected.some((r) => !DATE.test(r.date) || !MONEY.test(clean(r.amount)) || Number(clean(r.amount)) <= 0)) e.expected = 'Cada cobro esperado necesita fecha y monto mayor a 0';
    else if (!e.agreed && s.expected.reduce((a, r) => a + toCents(r.amount), 0) !== toCents(s.agreed)) e.expected = 'La suma de los cobros esperados debe ser igual al monto acordado';
  }
  return e;
}

export const NEW_CLIENT = '__new__';
export const NO_CLIENT = '__none__';

/** Avance cubierto (0–100) para la barra. */
export function coveredPct(j: Pick<Job, 'covered' | 'agreed_amount'>): number {
  const a = Number(j.agreed_amount);
  return a > 0 ? Math.min(100, Math.round((Number(j.covered) / a) * 100)) : 0;
}

// ── Fase 12-1: devoluciones de un trabajo o venta cobrado ──

/** "Devuelta" / "Devuelto" (total) o "Devolución parcial"; null sin devoluciones (o servidor < v1.25.0). */
export function refundBadge(j: Pick<Job, 'kind' | 'refund_state'>): string | null {
  if (j.refund_state === 'full') return j.kind === 'item' ? 'Devuelta' : 'Devuelto';
  if (j.refund_state === 'partial') return 'Devolución parcial';
  return null;
}

export interface RefundFormState {
  amount: string;
  date: string;
  accountId: string;
  note: string;
}

export function validateRefund(s: RefundFormState, today: string, refundable: string, jobDate: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!MONEY.test(clean(s.amount)) || Number(clean(s.amount)) <= 0) e.amount = 'Monto mayor a 0 con máximo 2 decimales';
  else if (toCents(s.amount) > toCents(refundable)) e.amount = `Hasta lo que queda por devolver (${refundable})`;
  if (!DATE.test(s.date) || s.date > today) e.date = 'Fecha de hoy o anterior';
  else if (s.date < jobDate) e.date = 'No antes de la fecha del trabajo';
  if (!s.accountId) e.account = 'Elige la cuenta';
  if (s.note.length > 255) e.note = 'Máximo 255 caracteres';
  return e;
}

/**
 * Cuánto restará del ingreso (la misma regla del servidor): sin factura, el monto; con factura, la
 * parte proporcional (monto × ingreso ÷ recibido) y el resto es IVA (solo un dato). Aproximado al centavo.
 */
export function refundPreview(j: Pick<JobDetail, 'invoiced' | 'received' | 'income' | 'refunds'>, amount: string): { income: string; vat: string } | null {
  const a = Number(clean(amount));
  if (!(a > 0)) return null;
  const received = Number(j.received);
  const gross = Number(j.income) + (j.refunds ?? []).reduce((t, r) => t + Number(r.income), 0);
  const income = !j.invoiced || received <= 0 ? a : Math.min(a, Math.round((a * gross * 100) / received) / 100);
  return { income: income.toFixed(2), vat: (a - income).toFixed(2) };
}
