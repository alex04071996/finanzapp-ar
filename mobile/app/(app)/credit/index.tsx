import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { creditApi } from '@/api/endpoints/credit';
import { QUERY_KEYS } from '@/constants/config';
import { CreditCardItem } from '@/components/credit/CreditCardItem';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { EmptyState } from '@/components/ui/EmptyState';
import { useOfflineData } from '@/offline/runtime';
import { cardsFromBundle } from '@/offline/selectors';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { usePendings } from '@/offline/runtime';
import { cycleChargedWithPendings } from '@/offline/pendingEffects';
import { WithPendings } from '@/components/offline/PendingRow';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function CreditCardsScreen() {
  const router = useRouter();
  // Fase 6-2: sin servidor, las tarjetas salen del paquete guardado.
  const { offline, bundle, updatedAt } = useOfflineData();
  const { active } = usePendings();
  const q = useQuery({
    queryKey: QUERY_KEYS.CREDIT_CARDS,
    queryFn: creditApi.getCards,
    enabled: !offline,
  });
  const { isLoading, refetch, isRefetching } = q;
  const data = offline && bundle ? cardsFromBundle(bundle) : q.data;

  if (!data && isLoading && !offline) return <LoadingSpinner message="Cargando tarjetas…" />;
  if (!data)
    return (
      <ErrorView
        message={offline ? 'Sin conexión y aún no hay datos guardados en este teléfono' : 'No se pudieron cargar las tarjetas'}
        onRetry={() => refetch()}
      />
    );

  if (data.length === 0) {
    return (
      <EmptyState
        icon="💳"
        title="Sin tarjetas"
        subtitle="Agrega tu primera tarjeta de crédito"
        action={{
          label: 'Agregar tarjeta',
          onPress: () => router.push('/credit/new'),
        }}
      />
    );
  }

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-lg font-bold text-gray-900 dark:text-gray-100">
          Tarjetas de crédito
        </Text>
        <TouchableOpacity
          className={`h-11 w-11 items-center justify-center rounded-full ${offline ? 'bg-gray-300 dark:bg-gray-700' : 'bg-primary'}`}
          disabled={offline}
          accessibilityLabel={offline ? 'Agregar tarjeta (requiere conexión)' : 'Agregar tarjeta'}
          accessibilityState={{ disabled: offline }}
          onPress={() => router.push('/credit/new')}
        >
          <Text className="text-xl font-bold text-on-primary">+</Text>
        </TouchableOpacity>
      </View>

      {offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <FlatList
        data={data}
        keyExtractor={(c) => c.id}
        contentContainerClassName="px-4 pb-6"
        refreshing={!offline && isRefetching}
        onRefresh={offline ? undefined : refetch}
        renderItem={({ item }) => {
          // Fase 6-3: cargos del ciclo con compras pendientes (debajo del confirmado).
          const charged = item.current_cycle?.total_charged ?? '0.00';
          return (
            <View>
              <CreditCardItem
                card={item}
                onPress={() =>
                  router.push({
                    pathname: '/credit/[cardId]',
                    params: { cardId: item.id },
                  })
                }
              />
              <View className="-mt-1 mb-2 px-4">
                <WithPendings confirmed={charged} projected={cycleChargedWithPendings(charged, active, item.id)} />
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}
