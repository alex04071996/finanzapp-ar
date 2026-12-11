import { Text, View } from 'react-native';
import type { Property, RentalContract } from '@finanzapp/contracts';
import { PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS, RENTAL_STATUS_LABELS, VALUATION_SOURCE_LABELS } from '@/constants/categoryLabels';
import { labelOf } from '@/lib/labelOf';
import { formatCurrency, formatDate } from '@/lib/format';

// Fase 10a-2 — piezas de inmuebles (solo lectura). Etiquetas tolerantes (Fix C1).
export const propertyTypeLabel = (t: string) => labelOf(PROPERTY_TYPE_LABELS, t, 'Inmueble');
export const propertyStatusLabel = (s: string) => labelOf(PROPERTY_STATUS_LABELS, s, s);
export const valuationSourceLabel = (s: string) => labelOf(VALUATION_SOURCE_LABELS, s, s);
export const rentalStatusLabel = (s: string) => labelOf(RENTAL_STATUS_LABELS, s, s);

export function depositText(c: RentalContract): string {
  const d = c.deposit;
  if (d.received) {
    if (d.settled_at) return `Depósito devuelto ${formatCurrency(d.returned ?? '0')}${Number(d.retained) > 0 ? ` · retenido ${formatCurrency(d.retained ?? '0')} (Rentas)` : ''}`;
    return `Depósito por devolver ${formatCurrency(d.held)}`;
  }
  return d.amount ? `Depósito pactado ${formatCurrency(d.amount)}, sin recibir` : 'Sin depósito';
}

export function PropertyRow({ p }: { p: Property }) {
  return (
    <View className="border-b border-gray-100 py-2.5 dark:border-gray-700">
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-semibold text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {p.name}
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(p.status === 'active' ? p.current_value : (p.sale_price ?? '0'))}</Text>
      </View>
      <Text className="text-xs text-gray-500 dark:text-gray-400">
        {propertyTypeLabel(p.type)}
        {p.status === 'active' ? ` · capital ${formatCurrency(p.equity)}` : ` · ${propertyStatusLabel(p.status)} el ${p.sold_at ? formatDate(p.sold_at) : '—'}`}
        {p.active_contract ? ` · renta ${formatCurrency(p.active_contract.amount)}` : ''}
      </Text>
    </View>
  );
}
