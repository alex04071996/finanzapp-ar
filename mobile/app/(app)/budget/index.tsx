import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { BudgetLineRow, budgetKeyName } from '@/components/budget/BudgetRows';
import { formatCurrency, formatDate } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { useBudget } from '@/offline/useBudget';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 8a-2 — presupuesto del mes en curso, SOLO lectura (se configura en la
// web). Sin conexión, el del paquete en caché.
export default function BudgetScreen() {
  const b = useBudget();
  const { updatedAt } = useOfflineData();
  const data = b.data;

  if (b.loading) return <LoadingSpinner message="Cargando presupuesto…" />;
  if (!data) {
    return (
      <ErrorView
        message={b.unavailable ? 'Sin conexión: el presupuesto aún no está en los datos guardados' : 'No se pudo cargar el presupuesto'}
        onRetry={() => void b.refetch()}
      />
    );
  }
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {b.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void b.refetch()} />}>
        <Text className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Solo lectura: los límites se configuran en la web. Los avisos al 80 %, 100 % y al rebasarlo no bloquean tus registros.
        </Text>
        {!data.has_limits ? (
          <AppCard>
            <Text className="text-base text-gray-900 dark:text-gray-100">Aún no tienes límites de presupuesto.</Text>
            <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">Gastado este mes: {formatCurrency(data.global.spent)}</Text>
          </AppCard>
        ) : (
          <>
            <AppCard>
              {data.global.limit !== null ? (
                <BudgetLineRow line={data.global} />
              ) : (
                <Text className="text-sm text-gray-700 dark:text-gray-300">Sin límite global · gastado {formatCurrency(data.global.spent)}</Text>
              )}
              {Number(data.global.committed) > 0 ? (
                <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Comprometido: {formatCurrency(data.global.committed)}
                  {Number(data.global.committed_estimated) > 0 ? ` (incluye ${formatCurrency(data.global.committed_estimated)} estimado)` : ''}
                </Text>
              ) : null}
            </AppCard>
            {data.categories.length > 0 ? (
              <>
                <SectionHeader title="Por categoría" />
                <AppCard>
                  {data.categories.map((l) => (
                    <BudgetLineRow key={l.key} line={l} />
                  ))}
                </AppCard>
              </>
            ) : null}
          </>
        )}
        {data.unlimited.length > 0 ? (
          <>
            <SectionHeader title="Sin límite propio" />
            <AppCard>
              {data.unlimited.map((u) => (
                <View key={u.key} className="flex-row justify-between py-1.5">
                  <Text className="text-sm text-gray-800 dark:text-gray-200">{budgetKeyName(u.key)}</Text>
                  <Text className="text-sm text-gray-800 dark:text-gray-200">{formatCurrency(u.spent)}</Text>
                </View>
              ))}
              <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Cuentan para el global.</Text>
            </AppCard>
          </>
        ) : null}
        {data.committed_items.length > 0 ? (
          <>
            <SectionHeader title="Comprometido del mes" />
            <AppCard>
              {data.committed_items.map((i) => (
                <View key={`${i.template_id}-${i.date}`} className="flex-row justify-between py-1.5">
                  <Text className="flex-1 pr-2 text-sm text-gray-800 dark:text-gray-200" numberOfLines={1}>
                    {formatDate(i.date)} · {i.description}
                  </Text>
                  <Text className="text-sm text-gray-800 dark:text-gray-200">
                    {i.amount === null ? 'Sin historial' : `${formatCurrency(i.amount)}${i.estimated ? ' (est.)' : ''}`}
                  </Text>
                </View>
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
