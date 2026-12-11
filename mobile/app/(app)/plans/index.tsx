import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { AvailableLine, PlanRow } from '@/components/plans/PlanRows';
import { formatCurrency } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { usePlans } from '@/offline/usePlans';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 8b-1 — metas y compras planificadas, SOLO lectura (se crean y gestionan
// en la web). Sin conexión, las del paquete en caché.
export default function PlansScreen() {
  const plans = usePlans();
  const { updatedAt } = useOfflineData();
  const data = plans.data;
  if (plans.loading) return <LoadingSpinner message="Cargando metas…" />;
  if (!data) {
    return (
      <ErrorView
        message={plans.unavailable ? 'Sin conexión: las metas aún no están en los datos guardados' : 'No se pudieron cargar las metas'}
        onRetry={() => void plans.refetch()}
      />
    );
  }
  const active = data.items.filter((p) => p.status === 'active');
  const closed = data.items.filter((p) => p.status !== 'active');
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {plans.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void plans.refetch()} />}>
        <Text className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Solo lectura: las metas se crean y se gestionan en la web. Lo apartado es un registro: no mueve dinero.
        </Text>
        <AppCard>
          <AvailableLine summary={data.summary} />
        </AppCard>
        <SectionHeader title={`Activas (${active.length})`} />
        <AppCard>
          {active.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin metas activas.</Text>
          ) : (
            active.map((p) => <PlanRow key={p.id} p={p} />)
          )}
        </AppCard>
        {closed.length > 0 ? (
          <>
            <SectionHeader title={`Cerradas (${closed.length})`} />
            <AppCard>
              {closed.map((p) => (
                <View key={p.id} className="flex-row justify-between py-1.5">
                  <Text className="flex-1 pr-2 text-sm text-gray-800 dark:text-gray-200" numberOfLines={1}>
                    {p.name} · {p.status === 'done' ? 'Cumplida' : 'Cancelada'}
                  </Text>
                  <Text className="text-sm text-gray-800 dark:text-gray-200">{formatCurrency(p.target_amount)}</Text>
                </View>
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
