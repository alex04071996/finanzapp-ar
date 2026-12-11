import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatCurrency, formatDate } from '@/lib/format';
import { useRecurringPending } from '@/offline/useRecurring';
import { useExpectedDividends } from '@/offline/useExpectedDividends';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { labelOf } from '@/lib/labelOf';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 8a-1 — lista "Por confirmar" (también sin conexión, desde la caché).
// Tocar una abre su confirmación prellenada. Las plantillas se gestionan en la web.
const KIND: Record<string, string> = {
  debit_expense: 'Gasto',
  debit_deposit: 'Depósito',
  credit_purchase: 'Compra con tarjeta',
  transfer: 'Traspaso',
  plan_contribution: 'Aportación a meta', // Fase 8b-1 (virtual)
  loan_payment: 'Pago de préstamo', // Fase 9-1
};

export default function RecurringPendingScreen() {
  const router = useRouter();
  const { items, loading, error, refetch, offline, unavailable } = useRecurringPending();
  const dividends = useExpectedDividends(); // Fase 10b-1
  if (loading) return <LoadingSpinner message="Cargando…" />;
  if (error) return <ErrorView message="No se pudo cargar lo pendiente" onRetry={() => void refetch()} />;
  if (unavailable && dividends.items.length === 0) return <EmptyState icon="📡" title="Sin datos guardados" subtitle="Conéctate una vez para guardar tus recurrentes en este teléfono." />;
  if (items.length === 0 && dividends.items.length === 0) return <EmptyState icon="✅" title="Nada por confirmar" subtitle="Las fechas de tus recurrentes y dividendos aparecerán aquí." />;
  return (
    <ScrollView
      className="flex-1 bg-surface dark:bg-gray-900"
      contentContainerClassName="p-4 pb-12"
      refreshControl={offline ? undefined : <RefreshControl refreshing={false} onRefresh={() => void (refetch(), dividends.refetch())} />}
    >
      {offline ? (
        <Text className="mb-3 text-xs text-gray-600 dark:text-gray-300">Sin conexión: lo que confirmes se enviará al volver la conexión.</Text>
      ) : null}
      <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
        {items.map((o) => {
          const t = o.template;
          // Fase 10a-2: la renta de un inmueble (depósito "Rentas" que siempre se confirma).
          const source = t.rental ? `${t.account?.name} · renta: ${t.rental.name}` : t.kind === 'plan_contribution' ? `Meta: ${t.plan?.name ?? '—'}` : t.kind === 'loan_payment' ? `${t.account?.name} · préstamo: ${t.loan?.name ?? '—'}` : t.kind === 'credit_purchase' ? t.card?.name : t.kind === 'transfer' ? `${t.account?.name} → ${t.to_account?.name}` : t.account?.name;
          return (
            <Pressable
              key={o.id}
              onPress={() => router.push({ pathname: '/recurring/confirm', params: { template: o.template_id, date: o.due_date } })}
              accessibilityRole="button"
              accessibilityLabel={`${t.description}, ${formatDate(o.due_date)}, ${t.amount ? formatCurrency(t.amount) : 'monto variable'}. Confirmar`}
              className="min-h-16 flex-row items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-700"
            >
              <View className="mr-3 flex-1">
                <Text className="text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
                  {t.description}
                </Text>
                <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
                  {t.rental ? 'Renta' : labelOf(KIND, t.kind, 'Movimiento')} · {formatDate(o.due_date)} · {source}
                </Text>
                {o.failure ? (
                  <Text className="mt-0.5 text-xs text-warning" numberOfLines={2}>
                    No se registró solo: {o.failure.message}
                  </Text>
                ) : null}
              </View>
              <Text className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                {t.amount ? formatCurrency(t.amount) : 'Variable'}
              </Text>
            </Pressable>
          );
        })}
        {/* Fase 10b-1: dividendos esperados (al efectivo de la casa de bolsa). */}
        {dividends.items.map((o) => (
          <Pressable
            key={o.key}
            onPress={() => router.push({ pathname: '/recurring/dividend', params: { key: o.key } })}
            accessibilityRole="button"
            accessibilityLabel={`Dividendo de ${o.instrument.ticker} en ${o.broker.name}, ${formatDate(o.due_date)}, estimado ${formatCurrency(o.estimated)}. Confirmar`}
            className="min-h-16 flex-row items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-700"
          >
            <View className="mr-3 flex-1">
              <Text className="text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
                Dividendo de {o.instrument.ticker}
              </Text>
              <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
                Dividendo · {formatDate(o.due_date)} · {o.broker.name}
              </Text>
            </View>
            <Text className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">{formatCurrency(o.estimated)}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}
