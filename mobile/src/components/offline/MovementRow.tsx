import { Text, View } from 'react-native';
import type { MovementDto } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from '@/lib/format';
import { categoryLabel } from '@/constants/categories';
import { labelOf } from '@/lib/labelOf';

// Fase 6-2 — renglón de un movimiento del paquete (formato del feed) para las
// listas sin conexión. Solo lectura: editar/borrar requiere conexión.
const KIND_LABEL: Record<MovementDto['kind'], string> = {
  expense: 'Gasto',
  income: 'Depósito',
  interest: 'Rendimiento',
  transfer: 'Traspaso',
  card_payment: 'Pago de tarjeta',
  adjustment: 'Ajuste con el banco',
  loan: 'Préstamo', // Fase 9-1
  investment: 'Inversión a plazo', // Fase 10a-1
  property: 'Inmueble', // Fase 10a-2 (compra/venta y depósitos en garantía)
  broker: 'Bolsa', // Fase 10b (depósito o retiro de casa de bolsa)
  refund: 'Devolución', // Fase 12-1 (devolución de una venta o trabajo cobrado)
};

// Fase 12-1: la original queda "Anulada"; la inversa es la "Anulación" (se anula solo en la web).
export function reversalNote(m: Pick<MovementDto, 'reversal'>): string {
  if (m.reversal?.role === 'reversed') return ' · Anulada';
  if (m.reversal?.role === 'reversal') return ' · Anulación';
  return '';
}

export function MovementRow({ m, accountId }: { m: MovementDto; accountId?: string }) {
  // Signo desde la cuenta que se mira: en un traspaso, entra si es el destino.
  let sign = '';
  if (m.signed_amount !== null) sign = m.signed_amount.startsWith('-') ? '−' : '+';
  else if (m.kind === 'transfer' && accountId) sign = m.account.id === accountId ? '−' : '+';
  else if (m.kind === 'card_payment') sign = m.flow === 'in' ? '+' : '−'; // Fase 12-1: la anulación entra
  const color = sign === '+' ? 'text-success' : sign === '−' ? 'text-gray-900 dark:text-gray-100' : 'text-gray-700 dark:text-gray-200';
  const detail =
    m.kind === 'transfer'
      ? `${m.account.name} → ${m.counterpart?.name ?? 'cuenta eliminada'}`
      : m.kind === 'card_payment' && m.paid_card
        ? m.flow === 'in' // Fase 12-1: la anulación regresa de la tarjeta a la cuenta
          ? `${m.paid_card.name} → ${m.account.name}`
          : `${m.account.name} → ${m.paid_card.name}`
        : m.account.name;
  return (
    <View className="flex-row items-center justify-between border-b border-gray-100 py-3 dark:border-gray-700">
      <View className="mr-3 flex-1">
        <Text className="text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {m.description}
        </Text>
        <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
          {labelOf(KIND_LABEL, m.kind, 'Movimiento')}
          {m.category ? ` · ${categoryLabel(m.category)}` : ''} · {formatDate(m.date)} · {detail}
          {reversalNote(m)}
        </Text>
      </View>
      <Text className={`text-sm font-semibold tabular-nums ${color}`}>
        {sign}
        {formatCurrency(m.amount)}
      </Text>
    </View>
  );
}
