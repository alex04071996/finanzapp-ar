import { Text, View } from 'react-native';
import type { BrokerSummary, PositionDto } from '@finanzapp/contracts';
import { INSTRUMENT_TYPE_LABELS, PRICE_SOURCE_LABELS } from '@/constants/categoryLabels';
import { labelOf } from '@/lib/labelOf';
import { formatCurrency, formatDate, formatPrice, formatQty } from '@/lib/format';

// Fase 10b — piezas de la bolsa (solo lectura). Etiquetas tolerantes (Fix C1): un
// tipo o fuente nuevos del servidor se muestran neutros, sin tronar.
export const instrumentTypeLabel = (t: string) => labelOf(INSTRUMENT_TYPE_LABELS, t, 'Instrumento');
export const priceSourceLabel = (s: string) => labelOf(PRICE_SOURCE_LABELS, s, s);

/** "+$220.21" / "−$5.00" (signo siempre visible; null → "—"). */
export function signedText(v: string | null): string {
  if (v === null) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatCurrency(Math.abs(n))}`;
}

/** Precio usado en el valor de mercado, o el aviso de que va al costo. */
export function priceText(p: PositionDto): string {
  if (!p.priced || !p.last_price) return 'Sin precio: al costo';
  return `${formatPrice(p.last_price.price)} al ${formatDate(p.last_price.date)} (${priceSourceLabel(p.last_price.source)})`;
}

export function BrokerRow({ b }: { b: BrokerSummary }) {
  return (
    <View className="border-b border-gray-100 py-2.5 dark:border-gray-700" accessible accessibilityLabel={`${b.name}: total ${formatCurrency(b.total)}, efectivo ${formatCurrency(b.cash)}`}>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-semibold text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {b.name}
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(b.total)}</Text>
      </View>
      <Text className="text-xs text-gray-500 dark:text-gray-400">
        Efectivo {formatCurrency(b.cash)} · posiciones {formatCurrency(b.positions_value)}
        {Number(b.dividends_pending) > 0 ? ` · dividendos por retirar ${formatCurrency(b.dividends_pending)}` : ''}
      </Text>
    </View>
  );
}

export function PositionRow({ p, brokerName }: { p: PositionDto; brokerName?: string }) {
  return (
    <View className="border-b border-gray-100 py-2.5 dark:border-gray-700">
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-semibold text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {p.instrument.ticker}
          <Text className="text-xs font-normal text-gray-500 dark:text-gray-400">
            {' '}
            · {instrumentTypeLabel(p.instrument.type)}
            {brokerName ? ` · ${brokerName}` : ''}
          </Text>
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(p.market_value)}</Text>
      </View>
      <Text className="text-xs text-gray-500 dark:text-gray-400">
        {formatQty(p.titles)} títulos · costo promedio {formatPrice(p.avg_cost)} · plusvalía {signedText(p.unrealized_gain)}
      </Text>
      <Text className={p.priced ? 'text-xs text-gray-500 dark:text-gray-400' : 'text-xs text-warning'}>
        {p.priced ? '' : '⚠️ '}
        {priceText(p)}
      </Text>
    </View>
  );
}
