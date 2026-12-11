import type { CreatePropertyRequest, CreateRentalContractRequest, Property, PropertyType, ValuationSource } from '@finanzapp/contracts';
import { PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS, RENTAL_STATUS_LABELS, VALUATION_SOURCE_LABELS } from '@finanzapp/labels';
import { labelOf } from '@/lib/labels';
import { clean, MONEY } from '@/features/investments/logic';
import { valuesOf } from '@/lib/values';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — textos y validación de los formularios de inmuebles (espejo de
// los DTO del API). Capital, rentabilidad y patrimonio los calcula el servidor.
// ─────────────────────────────────────────────────────────────────────────

export const PROPERTY_TYPES = valuesOf<PropertyType>({ casa: true, departamento: true, terreno: true, local: true, otro: true });
export const VALUATION_SOURCES = valuesOf<ValuationSource>({ appraisal: true, own_estimate: true });
export const propertyTypeLabel = (t: string) => labelOf(PROPERTY_TYPE_LABELS, t, 'Inmueble');
export const propertyStatusLabel = (s: string) => labelOf(PROPERTY_STATUS_LABELS, s, s);
export const valuationSourceLabel = (s: string) => labelOf(VALUATION_SOURCE_LABELS, s, s);
export const rentalStatusLabel = (s: string) => labelOf(RENTAL_STATUS_LABELS, s, s);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (s: string) => DATE.test(s);
export const money = (s: string) => Number(clean(s));
export const okMoney = (s: string, allowZero = false) => MONEY.test(clean(s)) && (allowZero || money(s) > 0);

export interface PropertyFormState {
  name: string;
  type: PropertyType;
  location: string;
  purchase_date: string;
  purchase_price: string;
  valuation: string;
  valuation_date: string;
  valuation_source: ValuationSource;
  record_outflow: boolean;
  outflow_amount: string;
  outflow_account_id: string;
  note: string;
}

export const emptyPropertyForm = (today: string): PropertyFormState => ({
  name: '',
  type: 'departamento',
  location: '',
  purchase_date: today,
  purchase_price: '',
  valuation: '',
  valuation_date: '',
  valuation_source: 'appraisal',
  record_outflow: false,
  outflow_amount: '',
  outflow_account_id: '',
  note: '',
});

export const formFromProperty = (p: Property): PropertyFormState => ({
  ...emptyPropertyForm(p.purchase_date),
  name: p.name,
  type: p.type,
  location: p.location ?? '',
  note: p.note ?? '',
});

export type PropertyErrors = Partial<Record<keyof PropertyFormState, string>>;

export function validatePropertyForm(s: PropertyFormState, today: string, editing: boolean): PropertyErrors {
  const e: PropertyErrors = {};
  if (!s.name.trim()) e.name = 'Indica el nombre del inmueble';
  if (editing) return e;
  if (!isDate(s.purchase_date) || s.purchase_date > today) e.purchase_date = 'Fecha de hoy o anterior';
  if (!okMoney(s.purchase_price)) e.purchase_price = 'Monto mayor a 0 con máximo 2 decimales';
  if (!okMoney(s.valuation)) e.valuation = 'Monto mayor a 0 con máximo 2 decimales';
  if (s.valuation_date && (!isDate(s.valuation_date) || s.valuation_date > today)) e.valuation_date = 'Fecha de hoy o anterior';
  if (s.record_outflow) {
    if (!okMoney(s.outflow_amount)) e.outflow_amount = 'Monto mayor a 0 con máximo 2 decimales';
    if (!s.outflow_account_id) e.outflow_account_id = 'Elige la cuenta';
  }
  return e;
}

export function createBody(s: PropertyFormState): CreatePropertyRequest {
  return {
    name: s.name.trim(),
    type: s.type,
    location: s.location.trim() || null,
    purchase_date: s.purchase_date,
    purchase_price: money(s.purchase_price),
    initial_valuation: { value: money(s.valuation), date: s.valuation_date || s.purchase_date, source: s.valuation_source },
    outflow: s.record_outflow ? { account_id: s.outflow_account_id, amount: money(s.outflow_amount) } : null,
    note: s.note.trim() || null,
  };
}

export interface ContractFormState {
  tenant: string;
  amount: string;
  payment_day: string;
  account_id: string;
  start_date: string;
  end_date: string;
  deposit_amount: string;
  note: string;
}

export const emptyContractForm = (today: string): ContractFormState => ({
  tenant: '',
  amount: '',
  payment_day: String(Number(today.slice(8, 10))),
  account_id: '',
  start_date: today,
  end_date: '',
  deposit_amount: '',
  note: '',
});

export type ContractErrors = Partial<Record<keyof ContractFormState, string>>;

export function validateContractForm(s: ContractFormState, editing: boolean): ContractErrors {
  const e: ContractErrors = {};
  if (!s.tenant.trim()) e.tenant = 'Indica el inquilino';
  if (!okMoney(s.amount)) e.amount = 'Monto mayor a 0 con máximo 2 decimales';
  if (s.end_date && (!isDate(s.end_date) || (!editing && s.end_date < s.start_date))) e.end_date = 'Posterior al inicio';
  if (editing) return e;
  const day = Number(s.payment_day);
  if (!/^\d{1,2}$/.test(s.payment_day) || day < 1 || day > 31) e.payment_day = 'Del 1 al 31 (si el mes no lo tiene, el último día)';
  if (!s.account_id) e.account_id = 'Elige la cuenta';
  if (!isDate(s.start_date)) e.start_date = 'Fecha válida';
  if (s.deposit_amount && !okMoney(s.deposit_amount)) e.deposit_amount = 'Monto mayor a 0 con máximo 2 decimales';
  return e;
}

export function contractBody(s: ContractFormState): CreateRentalContractRequest {
  return {
    tenant: s.tenant.trim(),
    amount: money(s.amount),
    payment_day: Number(s.payment_day),
    account_id: s.account_id,
    start_date: s.start_date,
    end_date: s.end_date || null,
    deposit_amount: s.deposit_amount ? money(s.deposit_amount) : null,
    note: s.note.trim() || null,
  };
}

/** Periodo por omisión de la rentabilidad: los últimos 12 meses hasta hoy (365/366 días). */
export function lastTwelveMonths(today: string): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const from = new Date(Date.UTC(y - 1, m - 1, d + 1)).toISOString().slice(0, 10);
  return { from, to: today };
}
