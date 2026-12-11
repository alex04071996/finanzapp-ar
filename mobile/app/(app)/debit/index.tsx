import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { summaryApi } from '@/api/endpoints/summary';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency } from '@/lib/format';
import { AppCard } from '@/components/ui/AppCard';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { EmptyState } from '@/components/ui/EmptyState';
import { AccountItem } from '@/components/debit/AccountItem';
import { useOfflineData, usePendings } from '@/offline/runtime';
import { accountDeltaCents, fromCents, toCents } from '@/offline/pendingEffects';
import { WithPendings } from '@/components/offline/PendingRow';
import { accountsFromBundle, debitTotalsFromBundle, debitTotalsFromSummary } from '@/offline/selectors';
import { OfflineBanner, RequiresConnection } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function DebitAccountsScreen() {
  const router = useRouter();
  // Fase 6-2: sin servidor, cuentas y totales salen del paquete guardado.
  const { offline, bundle, updatedAt } = useOfflineData();
  const { active } = usePendings();
  const accountsQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNTS,
    queryFn: debitApi.getAccounts,
    enabled: !offline,
  });
  const summaryQ = useQuery({
    queryKey: QUERY_KEYS.SUMMARY,
    queryFn: summaryApi.get,
    enabled: !offline,
  });
  const accounts = offline && bundle ? accountsFromBundle(bundle) : accountsQ.data;

  if (!accounts && accountsQ.isLoading && !offline) return <LoadingSpinner message="Cargando cuentas…" />;
  if (!accounts)
    return (
      <ErrorView
        message={offline ? 'Sin conexión y aún no hay datos guardados en este teléfono' : 'No se pudieron cargar las cuentas'}
        onRetry={() => accountsQ.refetch()}
      />
    );

  if (accounts.length === 0) {
    return (
      <EmptyState
        icon="💰"
        title="Sin cuentas registradas"
        subtitle="Agrega tu primera cuenta o apartado"
        action={{
          label: 'Agregar cuenta',
          onPress: () => router.push('/debit/new'),
        }}
      />
    );
  }

  // Fase 6-3: variación de TODAS las cuentas por pendientes (los traspasos se anulan).
  const totalDelta = accounts.reduce((acc, a) => acc + accountDeltaCents(active, a.id), 0);
  const d = offline && bundle ? debitTotalsFromBundle(bundle) : summaryQ.data ? debitTotalsFromSummary(summaryQ.data) : null;

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-lg font-bold text-gray-900 dark:text-gray-100">
          Cuentas de débito
        </Text>
        <TouchableOpacity
          className={`h-11 w-11 items-center justify-center rounded-full ${offline ? 'bg-gray-300 dark:bg-gray-700' : 'bg-primary'}`}
          disabled={offline}
          accessibilityLabel={offline ? 'Agregar cuenta (requiere conexión)' : 'Agregar cuenta'}
          accessibilityState={{ disabled: offline }}
          onPress={() => router.push('/debit/new')}
        >
          <Text className="text-xl font-bold text-on-primary">+</Text>
        </TouchableOpacity>
      </View>

      {offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <FlatList
        data={accounts}
        keyExtractor={(a) => a.id}
        contentContainerClassName="px-4 pb-28"
        refreshing={!offline && accountsQ.isRefetching}
        onRefresh={offline ? undefined : accountsQ.refetch}
        ListHeaderComponent={
          d ? (
            <AppCard className="mb-4">
              <View className="flex-row justify-between py-1">
                <Text className="text-sm text-gray-500 dark:text-gray-400">
                  Total efectivo
                </Text>
                <Text className="text-sm text-gray-900 dark:text-gray-100">
                  {formatCurrency(d.total_cash)}
                </Text>
              </View>
              <View className="flex-row justify-between py-1">
                <Text className="text-sm text-gray-500 dark:text-gray-400">
                  Total ahorro con rendimiento
                </Text>
                <Text className="text-sm text-gray-900 dark:text-gray-100">
                  {formatCurrency(d.total_investment)}
                </Text>
              </View>
              <View className="mt-1 flex-row justify-between border-t border-gray-100 pt-2 dark:border-gray-700">
                <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  Balance total
                </Text>
                <View className="items-end">
                  <Text className="text-base font-bold text-accent">
                    {formatCurrency(d.total_balance)}
                  </Text>
                  <WithPendings confirmed={d.total_balance} projected={fromCents(toCents(d.total_balance) + totalDelta)} />
                </View>
              </View>
            </AppCard>
          ) : undefined
        }
        renderItem={({ item }) => {
          const delta = accountDeltaCents(active, item.id);
          return (
            <View>
              <AccountItem
                account={item}
                onPress={() =>
                  router.push({
                    pathname: '/debit/[accountId]',
                    params: { accountId: item.id },
                  })
                }
              />
              {delta !== 0 ? (
                <View className="-mt-1 mb-3 px-4">
                  <WithPendings confirmed={item.total_balance} projected={fromCents(toCents(item.total_balance) + delta)} />
                </View>
              ) : null}
            </View>
          );
        }}
        ListFooterComponent={
          offline ? (
            <RequiresConnection text="Corte mensual: requiere conexión con el servidor" />
          ) : (
            <TouchableOpacity
              className="mt-2 items-center py-2"
              onPress={() => router.push('/debit/period/close')}
            >
              <Text className="text-sm font-medium text-accent">
                Ver corte mensual →
              </Text>
            </TouchableOpacity>
          )
        }
      />

      <View className="absolute bottom-0 left-0 right-0 border-t border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <TouchableOpacity
          className="rounded-lg bg-primary py-3"
          onPress={() => router.push('/debit/transfer')}
        >
          <Text className="text-center text-base font-semibold text-on-primary">
            Transferir →
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
