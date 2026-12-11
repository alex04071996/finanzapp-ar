import { FlatList, Text, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { creditApi } from '@/api/endpoints/credit';
import { formatCurrency, formatDate, formatDateRange } from '@/lib/format';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { TransactionItem } from '@/components/credit/TransactionItem';
import { CycleAdjustments } from '@/components/credit/CycleAdjustments';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Saldo = cargado − pagado en centavos enteros, sin float (M4).
function saldoStr(charged: string, paid: string): string {
  const cents = Math.round(Number(charged) * 100) - Math.round(Number(paid) * 100);
  return (cents / 100).toFixed(2);
}

function CycleDetailScreen() {
  const params = useLocalSearchParams<{
    cardId: string;
    cycleId: string;
    start_date?: string;
    end_date?: string;
    total_charged?: string;
    total_paid?: string;
  }>();
  const headerStyles = useHeaderStyles();

  const txQ = useQuery({
    queryKey: ['credit', 'cycles', params.cycleId, 'transactions'],
    queryFn: () => creditApi.getTransactions({ cycleId: params.cycleId }),
  });

  const charged = params.total_charged ?? '0';
  const paid = params.total_paid ?? '0';
  const saldo = saldoStr(charged, paid);
  const pendiente = Number(saldo) > 0;

  const title =
    params.start_date && params.end_date
      ? `${formatDate(params.start_date)} → ${formatDate(params.end_date)}`
      : 'Ciclo';

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <Stack.Screen options={{ title, ...headerStyles }} />
      <FlatList
        data={txQ.data ?? []}
        keyExtractor={(t) => t.id}
        contentContainerClassName="p-4"
        ListHeaderComponent={
          <View>
            {/* ── Resumen del ciclo ── */}
            <AppCard className="mb-3">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
                  {params.start_date && params.end_date
                    ? formatDateRange(params.start_date, params.end_date)
                    : 'Ciclo cerrado'}
                </Text>
                <View className="rounded-full bg-gray-100 px-2 py-0.5 dark:bg-gray-700">
                  <Text className="text-[10px] font-medium text-gray-600 dark:text-gray-300">
                    Cerrado
                  </Text>
                </View>
              </View>
              <View className="mt-3 flex-row">
                <View className="flex-1">
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    Cargado
                  </Text>
                  <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                    {formatCurrency(charged)}
                  </Text>
                </View>
                <View className="flex-1">
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    Pagado
                  </Text>
                  <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                    {formatCurrency(paid)}
                  </Text>
                </View>
                <View className="flex-1">
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    Saldo
                  </Text>
                  <Text
                    className={`text-base font-semibold ${pendiente ? 'text-danger' : 'text-success'}`}
                  >
                    {formatCurrency(saldo)}
                  </Text>
                </View>
              </View>
            </AppCard>

            <SectionHeader title="Transacciones" />
            {txQ.isError ? (
              <ErrorView
                message="No se pudieron cargar las transacciones"
                onRetry={() => txQ.refetch()}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          txQ.isLoading ? (
            <LoadingSpinner message="Cargando transacciones…" />
          ) : txQ.isError ? undefined : (
            <EmptyState icon="🧾" title="Sin transacciones en este ciclo" />
          )
        }
        ListFooterComponent={<CycleAdjustments cardId={params.cardId} cycleId={params.cycleId} />}
        renderItem={({ item }) => (
          // Solo lectura: sin onPress ni Swipeable (es historial).
          <View className="overflow-hidden">
            <TransactionItem transaction={item} />
          </View>
        )}
      />
    </View>
  );
}

// Fase 6-2: los ciclos anteriores solo en línea (el actual se ve en la tarjeta).
export default withOnlineOnly(CycleDetailScreen, 'El detalle de un ciclo anterior');
