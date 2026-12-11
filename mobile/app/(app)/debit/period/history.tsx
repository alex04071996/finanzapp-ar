import { useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { formatCurrency, formatDate, formatMonthYear } from '@/lib/format';
import { AppCard } from '@/components/ui/AppCard';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { EmptyState } from '@/components/ui/EmptyState';
import type { MonthlyPeriod } from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function PeriodRow({ period }: { period: MonthlyPeriod }) {
  const [expanded, setExpanded] = useState(false);
  const closed = period.status === 'closed';

  const reconQ = useQuery({
    queryKey: ['debit', 'periods', period.id, 'reconciliation'],
    queryFn: () => debitApi.getReconciliation(period.id),
    enabled: expanded && closed,
  });

  return (
    <AppCard className="mb-3">
      <TouchableOpacity
        disabled={!closed}
        onPress={() => setExpanded((v) => !v)}
        className="flex-row items-center justify-between"
      >
        <View>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
            Periodo: {formatMonthYear(period.period_month, period.period_year)}
          </Text>
          <Text className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
            {closed ? '🔴 Cerrado' : '🟢 Abierto'}
            {closed && period.closed_at
              ? ` · ${formatDate(period.closed_at.slice(0, 10))}`
              : ''}
          </Text>
        </View>
        {closed ? (
          <Text className="text-xl text-gray-300 dark:text-gray-600">
            {expanded ? '▲' : '▼'}
          </Text>
        ) : null}
      </TouchableOpacity>

      {expanded && closed ? (
        <View className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
          {reconQ.isLoading ? (
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              Cargando…
            </Text>
          ) : reconQ.data && reconQ.data.length > 0 ? (
            reconQ.data.map((r) => (
              <View key={r.id} className="mb-2">
                <Text className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {r.account_name ?? r.account_id.slice(0, 8)}
                </Text>
                <Text className="text-xs text-gray-500 dark:text-gray-400">
                  Calc: {formatCurrency(r.calculated_balance)} · Real:{' '}
                  {formatCurrency(r.reported_balance)} · Dif:{' '}
                  {formatCurrency(r.difference)}
                  {r.difference_type ? ` · ${r.difference_type}` : ''}
                </Text>
              </View>
            ))
          ) : (
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              Sin reconciliaciones.
            </Text>
          )}
        </View>
      ) : null}
    </AppCard>
  );
}

function PeriodHistoryScreen() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['debit', 'periods'],
    queryFn: () => debitApi.getPeriods(),
  });

  if (isLoading) return <LoadingSpinner message="Cargando historial…" />;
  if (isError || !data)
    return (
      <ErrorView message="No se pudo cargar el historial" onRetry={() => refetch()} />
    );

  if (data.length <= 1) {
    return (
      <EmptyState
        icon="📅"
        title="Sin historial"
        subtitle="Solo el periodo actual está disponible."
      />
    );
  }

  return (
    <FlatList
      className="flex-1 bg-surface dark:bg-gray-900"
      contentContainerClassName="p-4"
      data={data}
      keyExtractor={(p) => p.id}
      renderItem={({ item }) => <PeriodRow period={item} />}
    />
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(PeriodHistoryScreen, 'El historial de cortes');
