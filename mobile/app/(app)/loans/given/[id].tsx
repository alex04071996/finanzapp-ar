import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { GIVEN_STATUS, givenProgress, givenSummary } from '@/components/loans/LoanRows';
import { formatCurrency, formatDate } from '@/lib/format';
import { labelOf } from '@/lib/labelOf';
import { useOfflineData } from '@/offline/runtime';
import { useLoanGivenDetail } from '@/offline/useLoans';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 9-2 — préstamo otorgado (solo lectura): monto, cobrado, por cobrar y los
// cobros; se registra y gestiona en la web.
export default function LoanGivenScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loan = useLoanGivenDetail(id ?? '');
  const { updatedAt } = useOfflineData();
  const g = loan.data;
  if (loan.loading) return <LoadingSpinner message="Cargando préstamo…" />;
  if (!g) return <ErrorView message={loan.offline ? 'Sin conexión: este préstamo no está en los datos guardados' : 'No se pudo cargar el préstamo'} onRetry={() => void loan.refetch()} />;
  const pct = givenProgress(g);
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {loan.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void loan.refetch()} />}>
        <AppCard>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{g.borrower}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {labelOf(GIVEN_STATUS, g.status)} · prestado el {formatDate(g.date)} desde {g.account.name}
          </Text>
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">{g.status === 'active' ? 'Por cobrar' : 'Monto'}</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(g.status === 'active' ? g.outstanding : g.principal)}</Text>
          <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" accessible accessibilityLabel={`Cobrado ${pct} %`}>
            <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </View>
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {givenSummary(g)} · cobrado {formatCurrency(g.collected)}
          </Text>
          {g.note ? <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{g.note}</Text> : null}
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">No es gasto ni ingreso: no entra en Estadísticas ni en el presupuesto.</Text>
        </AppCard>
        <SectionHeader title={`Cobros (${g.collections.length})`} />
        <AppCard>
          {g.collections.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Aún no te han pagado.</Text>
          ) : (
            g.collections.map((c) => (
              <View key={c.id} className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700">
                <Text className="text-sm text-gray-900 dark:text-gray-100">
                  {formatDate(c.date)} · {c.account.name}
                </Text>
                <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(c.amount)}</Text>
              </View>
            ))
          )}
        </AppCard>
      </ScrollView>
    </View>
  );
}
