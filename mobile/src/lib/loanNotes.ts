import { formatCurrency } from './format';

// Fase 9-1/9-2 — préstamos APARTE de la posición neta: "Préstamos: $X pendientes ·
// Por cobrar: $Y" (null si no hay ninguno).
export function loanNotes(receivedOutstanding: string | null | undefined, receivable: string | null | undefined): string | null {
  const parts: string[] = [];
  if (Number(receivedOutstanding ?? 0) > 0) parts.push(`Préstamos: ${formatCurrency(receivedOutstanding!)} pendientes`);
  if (Number(receivable ?? 0) > 0) parts.push(`Por cobrar: ${formatCurrency(receivable!)}`);
  return parts.length ? parts.join(' · ') : null;
}
