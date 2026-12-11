import type { ClassifyReconciliationRequest, DifferenceType } from '@finanzapp/contracts';
import { parseMoney } from '@/features/movements/forms/validation';

// ─────────────────────────────────────────────────────────────────────────
// Corte mensual en la web (Fase 3c-4): paridad con el asistente del móvil
// (mobile/app/(app)/debit/period/close.tsx). Lógica pura y probada.
// ─────────────────────────────────────────────────────────────────────────

export const DIFFERENCE_LABELS: Record<DifferenceType, string> = {
  unregistered_expense: 'Gasto no registrado',
  unregistered_deposit: 'Depósito no registrado',
  undefined: 'No sé / Indefinido',
};
export const DIFFERENCE_OPTIONS = (Object.keys(DIFFERENCE_LABELS) as DifferenceType[]).map((value) => ({
  value,
  label: DIFFERENCE_LABELS[value],
}));
export const NOTES_MAX = 255; // ClassifyReconciliationDto @MaxLength(255)

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const periodName = (month: number, year: number) => `${MONTHS[month - 1]} ${year}`;

// Saldo reportado: vacío o inválido → error; 0 permitido (@Min(0), 2 decimales).
export function reportedError(input: string): string | undefined {
  if (input.trim() === '') return 'Escribe el saldo real';
  const n = parseMoney(input);
  if (n === null) return 'Debe ser un número ≥ 0 con máximo 2 decimales';
  return undefined;
}

export const difference = (reported: number, calculated: number) => Math.round((reported - calculated) * 100) / 100;

// Paso 3: SOLO se envían las cuentas con diferencia que el usuario clasificó
// (igual que "Guardar clasificaciones" del móvil). Las demás quedan sin clasificar.
export function classificationsToSave(
  rows: { account_id: string; has_difference: boolean }[],
  selections: Record<string, DifferenceType | ''>,
  notes: Record<string, string>,
): { accountId: string; body: ClassifyReconciliationRequest }[] {
  return rows
    .filter((r) => r.has_difference && selections[r.account_id])
    .map((r) => {
      const note = notes[r.account_id]?.trim();
      return {
        accountId: r.account_id,
        body: { difference_type: selections[r.account_id] as DifferenceType, ...(note ? { notes: note } : {}) },
      };
    });
}
