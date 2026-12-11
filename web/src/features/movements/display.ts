import type { MovementDto } from '@finanzapp/contracts';
import type { Formatters } from '@/lib/format';
import { KIND_LABELS, movementAccount } from '@/lib/labels';
import { labelOf } from '@/lib/labels';

// Presentación de un movimiento en la tabla y el detalle (Fase 3c-1).

// Traspasos y pagos de tarjeta NO son gasto ni ingreso → sin signo (como el
// feed: signed_amount = null). El resto, con signo siempre visible; verde solo
// para ingresos e intereses.
export function amountDisplay(m: MovementDto, fmt: Formatters): { text: string; tone: 'positive' | 'neutral'; sr: string } {
  if (m.signed_amount === null) {
    const text = fmt.money(m.amount);
    return { text, tone: 'neutral', sr: `${labelOf(KIND_LABELS, m.kind, 'Movimiento')} de ${text}, no cuenta como gasto ni ingreso` };
  }
  const n = Number(m.signed_amount);
  const text = fmt.signedMoney(n);
  // Fase 3c-4: ajuste con el banco (cargo sube la deuda, abono la baja).
  if (m.kind === 'adjustment') {
    return { text, tone: n > 0 ? 'positive' : 'neutral', sr: `${n > 0 ? 'Abono' : 'Cargo'} con el banco de ${fmt.money(Math.abs(n))}` };
  }
  return { text, tone: n > 0 ? 'positive' : 'neutral', sr: `${n > 0 ? 'Ingreso' : 'Gasto'} de ${fmt.money(Math.abs(n))}` };
}

// Columna "Cuenta": en traspasos, origen → destino (cuenta eliminada si ya no existe).
export function accountDisplay(m: MovementDto): string {
  const own = movementAccount(m);
  // Pago de tarjeta ligado (Fase 3c-2): cuenta de débito → tarjeta pagada.
  // Fase 12-1: su anulación (entra) va de la tarjeta de regreso a la cuenta.
  if (m.kind === 'card_payment' && m.paid_card) return m.flow === 'in' ? `${m.paid_card.name} → ${own}` : `${own} → ${m.paid_card.name}`;
  if (m.kind !== 'transfer' || !m.counterpart) return own;
  const other = m.counterpart.name ?? '(cuenta eliminada)';
  return m.flow === 'out' ? `${own} → ${other}` : `${other} → ${own}`;
}

// Fase 12-1: marca de anulación (la original queda "Anulada"; la inversa es la "Anulación").
export function reversalLabel(m: MovementDto): string | null {
  if (m.reversal?.role === 'reversed') return 'Anulada';
  if (m.reversal?.role === 'reversal') return 'Anulación';
  return null;
}

export const sourceLabel = (m: MovementDto) => (m.source === 'credit' ? 'Crédito' : 'Débito');
