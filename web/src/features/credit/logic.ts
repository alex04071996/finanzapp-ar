import type {
  ActiveInstallmentPlan,
  CreateCardRequest,
  NearCutoffAssignment,
  NearCutoffTransaction,
} from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Lógica de las pantallas de Crédito (Fase 3c-2), pura y probada. Replica las
// reglas del móvil y del backend; el servidor sigue siendo la autoridad.
// ─────────────────────────────────────────────────────────────────────────

// ── Cashback: se redime SOLO contra la deuda del ciclo anterior cerrado ──
export type CashbackState = 'empty' | 'available' | 'no_previous_debt' | 'exceeds_debt';

export function cashbackState(balance: number, deudaAnterior: number): CashbackState {
  if (!(balance > 0)) return 'empty';
  if (!(deudaAnterior > 0)) return 'no_previous_debt';
  if (balance > deudaAnterior) return 'exceeds_debt';
  return 'available';
}

// ── Planes a meses: "Cuota X de Y" (X = pagadas + 1, como el móvil) ──
export function installmentLabel(p: Pick<ActiveInstallmentPlan, 'installments_paid' | 'total_installments'>): string {
  return `Cuota ${Math.min(p.installments_paid + 1, p.total_installments)} de ${p.total_installments}`;
}

// ── Vencimiento: texto SIEMPRE (el color nunca es la única señal) ──
export type DueTone = 'overdue' | 'today' | 'soon' | 'normal';

export function dueStatus(days: number): { tone: DueTone; label: string } {
  if (days < 0) return { tone: 'overdue', label: `Venció hace ${Math.abs(days)} ${Math.abs(days) === 1 ? 'día' : 'días'}` };
  if (days === 0) return { tone: 'today', label: 'Vence hoy' };
  if (days <= 7) return { tone: 'soon', label: `Vence en ${days} ${days === 1 ? 'día' : 'días'}` };
  return { tone: 'normal', label: `Vence en ${days} días` };
}

export function cutoffLabel(days: number): string {
  if (days < 0) return 'Corte pendiente de procesar';
  if (days === 0) return 'Corte hoy';
  return `Corte en ${days} ${days === 1 ? 'día' : 'días'}`;
}

// ── Compras cerca del corte: por omisión se quedan en el ciclo anterior ──
export type CutoffChoice = 'previous' | 'current';

export function nearCutoffAssignments(
  items: Pick<NearCutoffTransaction, 'id'>[],
  choices: Record<string, CutoffChoice>,
): NearCutoffAssignment[] {
  return items.map((t) => ({
    transaction_id: t.id,
    action: (choices[t.id] ?? 'previous') === 'current' ? 'move_to_current' : 'keep_previous',
  }));
}

// ── Tarjeta: validaciones equivalentes a CreateCardDto ──
export interface CardFormState {
  name: string;
  cut_off_day: string;
  payment_due_day: string;
  reminder_days_before: 1 | 2 | 3;
}
export type CardField = keyof CardFormState;
export const CARD_NAME_MAX = 100; // @MaxLength(100)

function dayError(v: string, label: string): string | undefined {
  if (!/^\d{1,2}$/.test(v.trim())) return `Elige el ${label}`;
  const n = Number(v);
  return n >= 1 && n <= 31 ? undefined : `El ${label} debe estar entre 1 y 31`;
}

export function validateCard(
  s: CardFormState,
): { ok: true; value: CreateCardRequest } | { ok: false; errors: Partial<Record<CardField, string>> } {
  const errors: Partial<Record<CardField, string>> = {};
  if (!s.name.trim()) errors.name = 'El nombre es obligatorio';
  else if (s.name.trim().length > CARD_NAME_MAX) errors.name = `El nombre admite máximo ${CARD_NAME_MAX} caracteres`;
  const cut = dayError(s.cut_off_day, 'día de corte');
  const pay = dayError(s.payment_due_day, 'día límite de pago');
  if (cut) errors.cut_off_day = cut;
  if (pay) errors.payment_due_day = pay;
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: s.name.trim(),
      cut_off_day: Number(s.cut_off_day),
      payment_due_day: Number(s.payment_due_day),
      reminder_days_before: s.reminder_days_before,
    },
  };
}

// Diferencia del ajuste de cashback (vista previa con signo).
export function cashbackAdjustment(real: string, current: number): number | null {
  const s = real.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round((Number(s) - current) * 100) / 100;
}

// ── Fase 3c-4: conciliación con el banco (vista previa, misma regla que el servidor) ──
// Deuda de la app = anterior + actual (sin cuotas futuras). Diferencia = banco − app:
//   > 0 → cargo al ciclo actual; < 0 → abono: primero la deuda anterior, el resto al actual.
export type ReconcilePreview =
  | { state: 'invalid'; error: string }
  | { state: 'equal' }
  | { state: 'charge'; diff: number; amount: number }
  | { state: 'credit'; diff: number; amount: number; toPrevious: number; toCurrent: number };

const cents = (n: number) => Math.round(n * 100) / 100;

export function reconcilePreview(bank: string, appDebt: number, prevDebt: number): ReconcilePreview {
  const s = bank.trim().replace(/,(?=\d{3}(\D|$))/g, '');
  if (s === '') return { state: 'invalid', error: 'Escribe el saldo que marca tu banco' };
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { state: 'invalid', error: 'El saldo debe ser un número ≥ 0 con máximo 2 decimales' };
  const diff = cents(Number(s) - appDebt);
  if (diff === 0) return { state: 'equal' };
  if (diff > 0) return { state: 'charge', diff, amount: diff };
  const amount = -diff;
  const toPrevious = prevDebt > 0 ? Math.min(amount, prevDebt) : 0;
  return { state: 'credit', diff, amount, toPrevious: cents(toPrevious), toCurrent: cents(amount - toPrevious) };
}

export const ADJUSTMENT_REASON_LABELS = {
  interest: 'Intereses',
  fee: 'Comisión',
  tax: 'IVA',
  bonus: 'Bonificación',
  other: 'Otro',
} as const satisfies Record<import('@finanzapp/contracts').CreditAdjustmentReason, string>;
