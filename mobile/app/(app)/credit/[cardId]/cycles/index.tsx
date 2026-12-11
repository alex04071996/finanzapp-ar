import { ActivityIndicator, FlatList, Text, TouchableOpacity, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { creditApi } from '@/api/endpoints/credit';
import { formatCurrency, formatDateRange } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Saldo = cargado − pagado, en centavos enteros para evitar el float (M4).
function saldoStr(charged: string, paid: string): string {
  const cents = Math.round(Number(charged) * 100) - Math.round(Number(paid) * 100);
  return (cents / 100).toFixed(2);
}

function CyclesHistoryScreen() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const router = useRouter();
  const headerStyles = useHeaderStyles();

  const cardQ = useQuery({
    queryKey: ['credit', 'cards', cardId],
    queryFn: () => creditApi.getCard(cardId),
  });

  const q = useInfiniteQuery({
    queryKey: ['credit', 'cards', cardId, 'cycles', 'history'],
    queryFn: ({ pageParam }) => creditApi.getCycles(cardId, pageParam),
    initialPageParam: 0,
    // getCycles pide limit=12; si el lote vino lleno, puede haber más.
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === 12 ? allPages.length * 12 : undefined,
  });

  if (q.isLoading) return <LoadingSpinner message="Cargando ciclos…" />;
  if (q.isError)
    return (
      <ErrorView
        message="No se pudo cargar el historial"
        onRetry={() => q.refetch()}
      />
    );

  // Solo ciclos cerrados (el ciclo abierto actual vive en la pantalla de la tarjeta).
  const cycles = (q.data?.pages.flat() ?? []).filter((c) => c.status === 'closed');

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <Stack.Screen
        options={{
          title: cardQ.data ? `Historial — ${cardQ.data.name}` : 'Historial',
          ...headerStyles,
        }}
      />
      <FlatList
        data={cycles}
        keyExtractor={(c) => c.id}
        contentContainerClassName="p-4"
        ListEmptyComponent={<EmptyState icon="📜" title="Sin ciclos anteriores" />}
        renderItem={({ item }) => {
          const saldo = saldoStr(item.total_charged, item.total_paid);
          const pendiente = Number(saldo) > 0;
          return (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() =>
                router.push({
                  pathname: '/credit/[cardId]/cycles/[cycleId]',
                  params: {
                    cardId,
                    cycleId: item.id,
                    start_date: item.start_date,
                    end_date: item.end_date,
                    total_charged: item.total_charged,
                    total_paid: item.total_paid,
                  },
                })
              }
              className="mb-2 flex-row items-center rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
            >
              <View className="flex-1 pr-2">
                <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  {formatDateRange(item.start_date, item.end_date)}
                </Text>
                <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Cargado: {formatCurrency(item.total_charged)}
                </Text>
                <Text className="text-xs text-gray-500 dark:text-gray-400">
                  Pagado: {formatCurrency(item.total_paid)}
                </Text>
                <Text
                  className={`mt-1 text-sm font-semibold ${pendiente ? 'text-danger' : 'text-success'}`}
                >
                  Saldo: {formatCurrency(saldo)}
                </Text>
              </View>
              <Text className="text-2xl text-gray-300 dark:text-gray-600">›</Text>
            </TouchableOpacity>
          );
        }}
        ListFooterComponent={
          q.hasNextPage ? (
            <TouchableOpacity
              className="mt-2 rounded-lg border border-control py-3"
              disabled={q.isFetchingNextPage}
              onPress={() => q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? (
                <ActivityIndicator className="text-primary" />
              ) : (
                <Text className="text-center font-medium text-accent">
                  Cargar más
                </Text>
              )}
            </TouchableOpacity>
          ) : undefined
        }
      />
    </View>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(CyclesHistoryScreen, 'El historial de ciclos');
