import type {
  CreateRecurringTemplateRequest,
  OccurrenceStatus,
  RecurringEndType,
  RecurringFrequency,
  RecurringKind,
  RecurringTemplate,
} from '@finanzapp/contracts';
import { dmy } from '@/lib/dates';

// Fase 8a-1 — textos de UI de recurrentes (las REGLAS de fechas viven solo en el
// servidor: las próximas fechas vienen de la API o de /recurring/preview).

export const KIND_LABELS: Record<RecurringKind, string> = {
  debit_expense: 'Gasto de débito',
  debit_deposit: 'Depósito',
  credit_purchase: 'Compra con tarjeta',
  transfer: 'Traspaso',
  plan_contribution: 'Aportación a meta', // Fase 8b-1 (virtual: no mueve dinero)
  loan_payment: 'Pago de préstamo', // Fase 9-1 (se crea desde Préstamos)
};

export const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  weekly: 'Semanal',
  biweekly: 'Cada 2 semanas',
  semimonthly: 'Quincenal (15 y último día)',
  monthly: 'Mensual',
  bimonthly: 'Bimestral',
  every_n_months: 'Cada N meses',
  yearly: 'Anual',
};

export const END_LABELS: Record<RecurringEndType, string> = {
  none: 'Sin fin',
  date: 'Hasta una fecha',
  count: 'Número de veces',
};

export const OCCURRENCE_STATUS_LABELS: Record<OccurrenceStatus, string> = {
  por_confirmar: 'Por confirmar',
  confirmada: 'Confirmada',
  omitida: 'Omitida',
  registrada_auto: 'Registrada automáticamente',
};

const DAY = (iso: string) => Number(iso.slice(8, 10));

// "Cada 2 meses, día 31" (con el día del inicio).
export function ruleText(t: Pick<RecurringTemplate, 'frequency' | 'interval_months' | 'start_date' | 'end_type' | 'end_date' | 'max_occurrences'>): string {
  const day = DAY(t.start_date);
  const base = {
    weekly: 'Cada semana',
    biweekly: 'Cada 2 semanas',
    semimonthly: 'Día 15 y último de cada mes',
    monthly: `Cada mes, día ${day}`,
    bimonthly: `Cada 2 meses, día ${day}`,
    every_n_months: `Cada ${t.interval_months} meses, día ${day}`,
    yearly: `Cada año, ${dmy(t.start_date).slice(0, 5)}`,
  }[t.frequency] ?? t.frequency; // Fix C1: frecuencia nueva → valor crudo
  const end =
    t.end_type === 'date' && t.end_date ? ` · hasta ${dmy(t.end_date)}` : t.end_type === 'count' ? ` · ${t.max_occurrences} veces` : '';
  return base + end;
}

// Cuenta / tarjeta legible ("Banco Norte → Ahorro", "Tarjeta Azul · crédito").
export function sourceText(
  t: Pick<RecurringTemplate, 'kind' | 'account' | 'to_account' | 'card'> & { plan?: RecurringTemplate['plan']; loan?: RecurringTemplate['loan']; rental?: RecurringTemplate['rental'] },
): string {
  const arch = (r: { name: string; archived: boolean } | null | undefined) => (r ? (r.archived ? `${r.name} (archivada)` : r.name) : '—');
  if (t.rental) return `${arch(t.account)} · renta: ${t.rental.name}${t.rental.archived ? ' (contrato terminado)' : ''}`; // Fase 10a-2
  if (t.kind === 'plan_contribution') return `Meta: ${t.plan ? `${t.plan.name}${t.plan.archived ? ' (cerrada)' : ''}` : '—'}`; // Fase 8b-1
  if (t.kind === 'loan_payment') return `${arch(t.account)} · préstamo: ${t.loan?.name ?? '—'}`; // Fase 9-1
  if (t.kind === 'credit_purchase') return `${arch(t.card)} · crédito`;
  if (t.kind === 'transfer') return `${arch(t.account)} → ${arch(t.to_account)}`;
  return arch(t.account);
}

// ── Formulario ──
export interface TemplateFormState {
  kind: RecurringKind;
  account_id: string;
  to_account_id: string;
  card_id: string;
  plan_id: string; // Fase 8b-1: aportación a meta
  description: string;
  variable: boolean;
  amount: string;
  category: string; // '' = sin categoría
  cashback: string; // % ('' = sin cashback)
  frequency: RecurringFrequency;
  interval_months: string;
  start_date: string;
  end_type: RecurringEndType;
  end_date: string;
  max_occurrences: string;
  mode: 'confirm' | 'auto';
}
export type TemplateField = keyof TemplateFormState;
export type TemplateErrors = Partial<Record<TemplateField, string>>;

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (s: string) => Number(s.replace(/,/g, '').trim());

export function emptyTemplateForm(today: string): TemplateFormState {
  return {
    kind: 'debit_expense', account_id: '', to_account_id: '', card_id: '', plan_id: '', description: '', variable: false, amount: '',
    category: '', cashback: '', frequency: 'monthly', interval_months: '3', start_date: today, end_type: 'none', end_date: '',
    max_occurrences: '12', mode: 'confirm',
  };
}

export function formFromTemplate(t: RecurringTemplate): TemplateFormState {
  return {
    kind: t.kind,
    account_id: t.account?.id ?? '',
    to_account_id: t.to_account?.id ?? '',
    card_id: t.card?.id ?? '',
    plan_id: t.plan?.id ?? '',
    description: t.description,
    variable: t.amount === null,
    amount: t.amount ?? '',
    category: t.category ?? '',
    cashback: t.cashback_percentage ?? '',
    frequency: t.frequency,
    interval_months: String(t.interval_months ?? 3),
    start_date: t.start_date,
    end_type: t.end_type,
    end_date: t.end_date ?? '',
    max_occurrences: String(t.max_occurrences ?? 12),
    mode: t.mode,
  };
}

// Validación equivalente a la del servidor (que sigue siendo la autoridad).
export function validateTemplate(
  s: TemplateFormState,
): { ok: true; value: CreateRecurringTemplateRequest } | { ok: false; errors: TemplateErrors } {
  const e: TemplateErrors = {};
  const isPlan = s.kind === 'plan_contribution';
  if (s.kind !== 'credit_purchase' && !isPlan && !s.account_id) e.account_id = 'Elige la cuenta';
  if (isPlan && !s.plan_id) e.plan_id = 'Elige la meta';
  if (s.kind === 'transfer' && !s.to_account_id) e.to_account_id = 'Elige la cuenta destino';
  if (s.kind === 'transfer' && s.to_account_id && s.to_account_id === s.account_id) e.to_account_id = 'Debe ser distinta de la de origen';
  if (s.kind === 'credit_purchase' && !s.card_id) e.card_id = 'Elige la tarjeta';
  if (!s.description.trim()) e.description = 'Escribe una descripción';
  if (!s.variable && (!MONEY.test(s.amount.replace(/,/g, '').trim()) || num(s.amount) <= 0)) e.amount = 'Monto mayor a 0 con máximo 2 decimales';
  if (s.kind === 'credit_purchase' && s.cashback.trim() && !(num(s.cashback) >= 0.01 && num(s.cashback) <= 100)) e.cashback = 'Entre 0.01 y 100';
  if (s.frequency === 'every_n_months' && !(Number.isInteger(num(s.interval_months)) && num(s.interval_months) >= 2 && num(s.interval_months) <= 60)) {
    e.interval_months = 'Entre 2 y 60 meses';
  }
  if (!DATE.test(s.start_date)) e.start_date = 'Fecha de inicio inválida';
  if (s.end_type === 'date' && (!DATE.test(s.end_date) || s.end_date < s.start_date)) e.end_date = 'Fecha de fin igual o posterior al inicio';
  if (s.end_type === 'count' && !(Number.isInteger(num(s.max_occurrences)) && num(s.max_occurrences) >= 1 && num(s.max_occurrences) <= 1000)) {
    e.max_occurrences = 'Entre 1 y 1000';
  }
  if (Object.keys(e).length) return { ok: false, errors: e };
  const value: CreateRecurringTemplateRequest = {
    kind: s.kind,
    description: s.description.trim(),
    amount: s.variable ? null : num(s.amount),
    category: s.kind === 'transfer' || isPlan || !s.category ? null : (s.category as CreateRecurringTemplateRequest['category']),
    frequency: s.frequency,
    interval_months: s.frequency === 'every_n_months' ? num(s.interval_months) : null,
    start_date: s.start_date,
    end_type: s.end_type,
    end_date: s.end_type === 'date' ? s.end_date : null,
    max_occurrences: s.end_type === 'count' ? num(s.max_occurrences) : null,
    mode: s.variable ? 'confirm' : s.mode,
  };
  if (isPlan) {
    value.plan_id = s.plan_id;
  } else if (s.kind === 'credit_purchase') {
    value.card_id = s.card_id;
    value.cashback_percentage = s.cashback.trim() ? num(s.cashback) : null;
  } else {
    value.account_id = s.account_id;
    if (s.kind === 'transfer') value.to_account_id = s.to_account_id;
  }
  return { ok: true, value };
}

// Fase 12-3 — prellenado del formulario desde una sugerencia (aceptar no crea nada).
export function formFromRequest(t: CreateRecurringTemplateRequest): Partial<TemplateFormState> {
  return {
    kind: t.kind,
    account_id: t.account_id ?? '',
    card_id: t.card_id ?? '',
    description: t.description,
    variable: t.amount === null,
    amount: t.amount === null ? '' : t.amount.toFixed(2),
    category: t.category ?? '',
    frequency: t.frequency,
    start_date: t.start_date,
    end_type: t.end_type,
    mode: t.mode,
  };
}
