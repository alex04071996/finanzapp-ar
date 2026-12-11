import { Text, View } from 'react-native';
import type { NetWorthBreakdown } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { formatCurrency, formatDate } from '@/lib/format';

// Fase 10a-2 — patrimonio total en el resumen (aparte de la liquidez neta). Fase 10b:
// liquidez neta + a plazo + efectivo en casas de bolsa + acciones (valor de mercado;
// fecha del precio; sin precio = costo) + por cobrar + inmuebles − préstamos recibidos
// − depósitos por devolver. Servidor < v1.21.0: disponible y tarjetas. Solo lectura.
function Line({ label, value, minus = false }: { label: string; value: string; minus?: boolean }) {
  return (
    <View className="flex-row items-center justify-between py-0.5">
      <Text className="text-xs text-gray-600 dark:text-gray-300">{label}</Text>
      <Text className="text-xs font-semibold text-gray-900 dark:text-gray-100">
        {minus && Number(value) > 0 ? '−' : ''}
        {formatCurrency(value)}
      </Text>
    </View>
  );
}

export function NetWorthCard({ nw }: { nw: NetWorthBreakdown }) {
  return (
    <AppCard>
      <Text className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Patrimonio total</Text>
      <Text className="mt-1 text-xl font-bold text-gray-900 dark:text-gray-100" accessibilityLabel={`Patrimonio total ${formatCurrency(nw.total)}`}>
        {formatCurrency(nw.total)}
      </Text>
      <View className="mt-2 border-t border-gray-100 pt-2 dark:border-gray-700">
        {nw.liquidity_net !== undefined ? <Line label="Liquidez neta" value={nw.liquidity_net} /> : <Line label="Disponible" value={nw.available} />}
        <Line label="A plazo" value={nw.term} />
        {Number(nw.broker_cash ?? 0) > 0 ? <Line label="En casas de bolsa" value={nw.broker_cash!} /> : null}
        {Number(nw.stocks ?? 0) > 0 ? (
          <Line
            label={`Acciones${nw.stocks_price_date ? ` (al ${formatDate(nw.stocks_price_date)})` : ''}${nw.stocks_unpriced ? ` · ${nw.stocks_unpriced} al costo` : ''}`}
            value={nw.stocks!}
          />
        ) : null}
        {Number(nw.receivable) > 0 ? <Line label="Por cobrar" value={nw.receivable} /> : null}
        <Line label="Inmuebles" value={nw.properties} />
        {Number(nw.loans_received) > 0 ? <Line label="Préstamos recibidos" value={nw.loans_received} minus /> : null}
        {nw.liquidity_net === undefined ? <Line label="Tarjetas" value={nw.cards} minus /> : null}
        {Number(nw.deposits_held) > 0 ? <Line label="Depósitos por devolver" value={nw.deposits_held} minus /> : null}
      </View>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Incluye inversiones, inmuebles y préstamos; la liquidez neta no.</Text>
    </AppCard>
  );
}
