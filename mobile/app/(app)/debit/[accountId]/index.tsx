import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
// Expo 57/58: `Swipeable` (legacy) desaparece en gesture-handler 3; mismo uso con la versión de Reanimated.
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AxiosError } from 'axios';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency } from '@/lib/format';
import { alertDialog, confirmDialog } from '@/lib/dialog';
import { AppCard } from '@/components/ui/AppCard';
import { AmountText } from '@/components/ui/AmountText';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { DebitTransactionItem } from '@/components/debit/DebitTransactionItem';
import { InvestmentConfigCard } from '@/components/debit/InvestmentConfigCard';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { useOfflineData, usePendings } from '@/offline/runtime';
import { accountDeltaCents, fromCents, mergeByDateDesc, toCents } from '@/offline/pendingEffects';
import { PendingRow, WithPendings } from '@/components/offline/PendingRow';
import { accountFromBundle, accountMovementsFromBundle } from '@/offline/selectors';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { MovementRow } from '@/components/offline/MovementRow';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function AccountDetailScreen() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets(); // footer fijo: separarlo de la barra de gestos
  const qc = useQueryClient();
  const headerStyles = useHeaderStyles();

  // Fase 6-2: sin servidor, cuenta y movimientos (90 días) salen del paquete.
  const { offline, bundle, updatedAt } = useOfflineData();
  const { active } = usePendings();
  const accountQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNT(accountId),
    queryFn: () => debitApi.getAccount(accountId),
    enabled: !offline,
  });
  const txQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_TRANSACTIONS(accountId),
    queryFn: () => debitApi.getTransactions({ accountId, limit: 30 }),
    enabled: !offline,
  });
  const onlineOnly = (fn: () => void) => () =>
    offline ? alertDialog('Requiere conexión', 'Esta acción solo está disponible en línea.') : fn();

  const deleteTx = useMutation({
    mutationFn: (id: string) => debitApi.deleteTransaction(id),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo eliminar el movimiento';
      alertDialog('No se puede eliminar', String(msg));
    },
  });

  async function confirmDeleteTx(id: string, description: string) {
    const ok = await confirmDialog(
      'Eliminar movimiento',
      `¿Eliminar "${description}"?`,
    );
    if (ok) deleteTx.mutate(id);
  }

  function editPrincipalConfig() {
    router.push({ pathname: '/debit/[accountId]/edit', params: { accountId } });
  }
  function editSubConfig() {
    router.push({
      pathname: '/debit/[accountId]/sub-config',
      params: { accountId },
    });
  }

  const account = offline && bundle ? accountFromBundle(bundle, accountId) : accountQ.data;
  if (!account && accountQ.isLoading && !offline) return <LoadingSpinner message="Cargando cuenta…" />;
  if (!account)
    return (
      <ErrorView
        message={offline ? 'Sin conexión: esta cuenta no está en los datos guardados' : 'No se pudo cargar la cuenta'}
        onRetry={() => accountQ.refetch()}
      />
    );

  const sub = account.sub_account;
  const transactions = offline ? [] : (txQ.data ?? []);
  const cachedMovements = offline && bundle ? accountMovementsFromBundle(bundle, accountId) : [];
  // Fase 6-3: pendientes que tocan esta cuenta (gasto, depósito, traspaso, pago).
  const accountPendings = active.filter((p) => p.accountId === accountId || p.toAccountId === accountId);
  const projectedBalance = fromCents(toCents(account.total_balance) + accountDeltaCents(active, accountId));

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <Stack.Screen
        options={{
          title: account.name,
          ...headerStyles,
          headerRight: () => (
            <View className="flex-row items-center">
              <SyncIndicator />
              {offline ? null : (
                <TouchableOpacity
                  onPress={() =>
                    router.push({
                      pathname: '/debit/[accountId]/edit',
                      params: { accountId },
                    })
                  }
                  accessibilityLabel="Editar cuenta"
                  className="min-h-11 justify-center px-2"
                >
                  <Text className="text-xl">⚙️</Text>
                </TouchableOpacity>
              )}
            </View>
          ),
        }}
      />

      {offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-28">
        {/* Saldo */}
        <AppCard>
          <Text className="mb-1 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
            Saldo total
          </Text>
          <AmountText amount={account.total_balance} size="xl" />
          <WithPendings confirmed={account.total_balance} projected={projectedBalance} />
          {sub ? (
            <Text className="mt-2 text-sm text-gray-500 dark:text-gray-400">
              Principal: {formatCurrency(account.current_balance)} · Excedente:{' '}
              {formatCurrency(sub.current_balance)}
            </Text>
          ) : null}
        </AppCard>

        {/* Configuración de inversión */}
        {account.type === 'investment' ? (
          <>
            <SectionHeader title="Ahorro con rendimiento" />
            <InvestmentConfigCard
              config={account.investment_config}
              capAmount={account.investment_config?.cap_amount}
              onEdit={onlineOnly(editPrincipalConfig)}
            />
            {sub ? (
              <>
                <SectionHeader title="Excedente" />
                {sub.annual_rate ? (
                  <InvestmentConfigCard
                    config={{
                      annual_rate: sub.annual_rate,
                      payment_frequency:
                        account.investment_config?.payment_frequency ?? 'daily',
                      weekdays_only: false,
                      cap_amount: null,
                    }}
                    onEdit={onlineOnly(editSubConfig)}
                  />
                ) : (
                  <AppCard>
                    <View className="mb-2 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
                      <Text className="text-sm text-warning">
                        ⚠️ Este excedente no genera rendimientos. Configura su
                        tasa.
                      </Text>
                    </View>
                    <TouchableOpacity onPress={onlineOnly(editSubConfig)}>
                      <Text className="font-medium text-accent">
                        Configurar →
                      </Text>
                    </TouchableOpacity>
                  </AppCard>
                )}
              </>
            ) : null}
          </>
        ) : null}

        {/* Movimientos */}
        <SectionHeader
          title={offline ? 'Últimos 90 días (guardados)' : 'Últimos movimientos'}
          action={{
            label: '+ Agregar',
            onPress: () =>
              router.push({
                pathname: '/debit/[accountId]/transactions/new',
                params: { accountId },
              }),
          }}
        />
        {offline ? (
          cachedMovements.length === 0 && accountPendings.length === 0 ? (
            <AppCard>
              <Text className="py-6 text-center text-gray-500 dark:text-gray-400">
                Sin movimientos en los últimos 90 días
              </Text>
            </AppCard>
          ) : (
            <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white px-4 dark:border-gray-700 dark:bg-gray-800">
              {mergeByDateDesc(cachedMovements, (m) => m.date, accountPendings).map((x) =>
                x.kind === 'pending' ? (
                  <View key={x.p.op.id} className="-mx-4">
                    <PendingRow p={x.p} router={router} accountId={accountId} />
                  </View>
                ) : (
                  <MovementRow key={`${x.item.source}:${x.item.id}`} m={x.item} accountId={accountId} />
                ),
              )}
            </View>
          )
        ) : txQ.isLoading ? (
          <AppCard>
            <Text className="py-4 text-center text-gray-500 dark:text-gray-400">
              Cargando…
            </Text>
          </AppCard>
        ) : transactions.length === 0 && accountPendings.length === 0 ? (
          <AppCard>
            <Text className="py-6 text-center text-gray-500 dark:text-gray-400">
              Sin movimientos registrados
            </Text>
          </AppCard>
        ) : (
          <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
            {mergeByDateDesc(transactions, (t) => t.transaction_date, accountPendings).map((x) => {
              if (x.kind === 'pending') {
                return <PendingRow key={x.p.op.id} p={x.p} router={router} accountId={accountId} />;
              }
              const t = x.item;
              const editable = t.type === 'deposit' || t.type === 'expense';
              if (!editable) {
                return <DebitTransactionItem key={t.id} transaction={t} />;
              }
              return (
                <Swipeable
                  key={t.id}
                  renderRightActions={() => (
                    <TouchableOpacity
                      className="items-center justify-center bg-danger-fill px-6"
                      onPress={() => confirmDeleteTx(t.id, t.description)}
                    >
                      <Text className="font-semibold text-white">Eliminar</Text>
                    </TouchableOpacity>
                  )}
                >
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() =>
                      router.push({
                        pathname: '/debit/[accountId]/transactions/[txId]/edit',
                        params: {
                          accountId,
                          txId: t.id,
                          amount: t.amount,
                          description: t.description,
                          transaction_date: t.transaction_date,
                          type: t.type,
                          category: t.category ?? '',
                        },
                      })
                    }
                  >
                    <DebitTransactionItem transaction={t} />
                  </TouchableOpacity>
                </Swipeable>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View
        className="absolute bottom-0 left-0 right-0 border-t border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
        style={{ paddingBottom: 16 + insets.bottom }}
      >
        <TouchableOpacity
          className="rounded-lg bg-primary py-3"
          onPress={() =>
            router.push({
              pathname: '/debit/transfer',
              params: { from: accountId },
            })
          }
        >
          <Text className="text-center text-base font-semibold text-on-primary">
            Transferir desde esta cuenta →
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
