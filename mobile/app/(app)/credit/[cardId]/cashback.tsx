import { useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { creditApi } from '@/api/endpoints/credit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency, formatRelativeDate } from '@/lib/format';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';
import { AmountText } from '@/components/ui/AmountText';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import type {
  CashbackAdjustmentRecord,
  CashbackRedemption,
} from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Historial combinado: redenciones (ingreso, verde) + ajustes manuales
// (corrección contable, neutro). Fix R1.
type HistoryItem =
  | { kind: 'redemption'; id: string; date: string; data: CashbackRedemption }
  | {
      kind: 'adjustment';
      id: string;
      date: string;
      data: CashbackAdjustmentRecord;
    };

function CashbackScreen() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const cbKey = ['credit', 'cards', cardId, 'cashback'];
  const cycleKey = ['credit', 'cards', cardId, 'cycle'];

  const [modalOpen, setModalOpen] = useState(false);
  const [realBalance, setRealBalance] = useState('');
  const [note, setNote] = useState('');
  const [reconcileError, setReconcileError] = useState<string | null>(null);

  const cashbackQ = useQuery({
    queryKey: cbKey,
    queryFn: () => creditApi.getCashback(cardId),
  });
  const cycleQ = useQuery({
    queryKey: cycleKey,
    queryFn: () => creditApi.getCurrentCycle(cardId),
  });

  const redeem = useMutation({
    mutationFn: () => creditApi.redeemCashback(cardId),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.dismissAll();
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo redimir el cashback';
      Alert.alert('No se pudo redimir', String(msg));
    },
  });

  const closeModal = () => {
    setModalOpen(false);
    setRealBalance('');
    setNote('');
    setReconcileError(null);
  };

  const reconcile = useMutation({
    mutationFn: () =>
      creditApi.reconcileCashback(cardId, {
        real_balance: Number(realBalance.trim()),
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      closeModal();
    },
    onError: (e) => {
      const msg = (e as AxiosError<{ message?: string | string[] }>).response
        ?.data?.message;
      setReconcileError(
        Array.isArray(msg)
          ? msg[0]
          : (msg ?? 'No se pudo ajustar el cashback'),
      );
    },
  });

  if (cashbackQ.isLoading || cycleQ.isLoading) {
    return <LoadingSpinner message="Cargando cashback…" />;
  }
  if (cashbackQ.isError || !cashbackQ.data || cycleQ.isError || !cycleQ.data) {
    return (
      <ErrorView
        message="No se pudo cargar el cashback"
        onRetry={() => {
          cashbackQ.refetch();
          cycleQ.refetch();
        }}
      />
    );
  }

  const cashback = parseFloat(cashbackQ.data.cashback_balance);
  const deudaAnterior = parseFloat(cycleQ.data.deuda_ciclo_anterior ?? '0');
  const canRedeem = cashback > 0 && deudaAnterior > 0 && cashback <= deudaAnterior;

  // Previsualización de la diferencia del ajuste.
  const realTrim = realBalance.trim();
  const realNum = Number(realTrim);
  const hasValidReal = realTrim !== '' && !Number.isNaN(realNum) && realNum >= 0;
  const diff = hasValidReal ? realNum - cashback : 0;
  const diffLabel = `${diff >= 0 ? '+' : '−'}${formatCurrency(
    Math.abs(diff).toFixed(2),
  )}`;

  const history: HistoryItem[] = [
    ...cashbackQ.data.redemptions.map(
      (r): HistoryItem => ({
        kind: 'redemption',
        id: r.id,
        date: r.redeemed_at,
        data: r,
      }),
    ),
    ...cashbackQ.data.adjustments.map(
      (a): HistoryItem => ({
        kind: 'adjustment',
        id: a.id,
        date: a.created_at,
        data: a,
      }),
    ),
  ].sort((x, y) => new Date(y.date).getTime() - new Date(x.date).getTime());

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <FlatList
        data={history}
        keyExtractor={(h) => `${h.kind}-${h.id}`}
        contentContainerClassName="p-4"
        ListHeaderComponent={
          <View>
            <AppCard className="mb-4">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
                💸 Cashback disponible
              </Text>
              <View className="mt-1">
                <AmountText
                  amount={cashbackQ.data.cashback_balance}
                  size="xl"
                  positive
                />
              </View>

              {cashback > 0 && (
                <>
                  <TouchableOpacity
                    className={`mt-4 rounded-lg py-3 ${
                      canRedeem
                        ? 'bg-success-fill'
                        : 'bg-gray-300 opacity-40 dark:bg-gray-700'
                    }`}
                    disabled={!canRedeem || redeem.isPending}
                    onPress={() => redeem.mutate()}
                  >
                    <Text className="text-center font-semibold text-white">
                      {canRedeem
                        ? `Redimir ${formatCurrency(cashbackQ.data.cashback_balance)} de cashback`
                        : 'Redimir cashback'}
                    </Text>
                  </TouchableOpacity>

                  {canRedeem && (
                    <Text className="mt-2 text-center text-xs text-gray-500 dark:text-gray-400">
                      Se aplicará como pago al ciclo anterior
                    </Text>
                  )}

                  {!canRedeem && deudaAnterior <= 0 && (
                    <Text className="mt-2 text-center text-xs text-yellow-600 dark:text-yellow-300">
                      ⚠️ Sin deuda pendiente del ciclo anterior. El cashback se
                      acumulará hasta tu próximo ciclo.
                    </Text>
                  )}

                  {!canRedeem && deudaAnterior > 0 && cashback > deudaAnterior && (
                    <Text className="mt-2 text-center text-xs text-yellow-600 dark:text-yellow-300">
                      ⚠️ El cashback ({formatCurrency(cashbackQ.data.cashback_balance)})
                      {' '}supera la deuda del ciclo anterior
                      {' '}({formatCurrency(cycleQ.data.deuda_ciclo_anterior)}).
                    </Text>
                  )}
                </>
              )}

              {cashback <= 0 && (
                <Text className="mt-4 text-center text-sm text-gray-500 dark:text-gray-400">
                  Sin cashback acumulado
                </Text>
              )}

              {/* Ajuste manual al valor real del banco (Fix R1): acción
                  secundaria, discreta. */}
              <TouchableOpacity
                className="mt-4 self-center"
                onPress={() => {
                  setReconcileError(null);
                  setModalOpen(true);
                }}
              >
                <Text className="text-xs font-medium text-accent underline">
                  Ajustar al real
                </Text>
              </TouchableOpacity>
            </AppCard>
            <SectionHeader title="Historial" />
          </View>
        }
        ListEmptyComponent={
          <EmptyState icon="🪙" title="Sin movimientos de cashback" />
        }
        renderItem={({ item }) => {
          if (item.kind === 'redemption') {
            return (
              <View className="flex-row items-center justify-between border-b border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
                <View className="flex-1 pr-2">
                  <Text className="text-base text-gray-900 dark:text-gray-100">
                    {item.data.description}
                  </Text>
                  <Text className="text-xs text-gray-400 dark:text-gray-500">
                    {formatRelativeDate(item.date)}
                  </Text>
                </View>
                <Text className="font-semibold text-success">
                  +{formatCurrency(item.data.amount)}
                </Text>
              </View>
            );
          }
          // Ajuste manual: color neutro (corrección contable, no ingreso/gasto).
          const adjNum = parseFloat(item.data.adjustment_amount);
          const adjLabel = `${adjNum >= 0 ? '+' : '−'}${formatCurrency(
            Math.abs(adjNum).toFixed(2),
          )}`;
          return (
            <View className="flex-row items-center justify-between border-b border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
              <View className="flex-1 pr-2">
                <Text className="text-base text-gray-700 dark:text-gray-300">
                  Ajuste manual
                </Text>
                {item.data.note ? (
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    {item.data.note}
                  </Text>
                ) : null}
                <Text className="text-xs text-gray-400 dark:text-gray-500">
                  {formatRelativeDate(item.date)}
                </Text>
              </View>
              <Text className="font-semibold text-gray-600 dark:text-gray-300">
                {adjLabel}
              </Text>
            </View>
          );
        }}
      />

      {/* Modal de reconciliación (Fix R1) */}
      <Modal
        visible={modalOpen}
        transparent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <View className="flex-1 items-center justify-center bg-black/50 px-6">
          <View className="w-full rounded-2xl bg-white p-5 dark:bg-gray-800">
            <Text className="text-lg font-bold text-gray-900 dark:text-gray-100">
              Ajustar cashback al valor real
            </Text>
            <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Ingresa el cashback acumulado que muestra tu banco. La diferencia
              se registrará como un ajuste.
            </Text>

            <View className="mt-4">
              <AppInput
                label="Balance real del banco"
                placeholder="$0.00"
                keyboardType="decimal-pad"
                value={realBalance}
                onChangeText={(t) => {
                  setRealBalance(t);
                  if (reconcileError) setReconcileError(null);
                }}
              />
              <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Balance actual en la app:{' '}
                {formatCurrency(cashbackQ.data.cashback_balance)}
              </Text>
            </View>

            <View className="mt-3">
              <AppInput
                placeholder="Motivo del ajuste (opcional)"
                value={note}
                onChangeText={setNote}
                maxLength={150}
              />
            </View>

            {hasValidReal && diff !== 0 && (
              <Text className="mt-3 text-sm text-gray-700 dark:text-gray-300">
                Se registrará un ajuste de {diffLabel}
              </Text>
            )}

            {reconcileError && (
              <Text className="mt-3 text-sm text-red-500 dark:text-red-400">
                {reconcileError}
              </Text>
            )}

            <View className="mt-5 flex-row justify-end gap-x-3">
              <TouchableOpacity
                className="rounded-lg px-4 py-2.5"
                onPress={closeModal}
                disabled={reconcile.isPending}
              >
                <Text className="font-medium text-gray-600 dark:text-gray-300">
                  Cancelar
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                className={`rounded-lg px-5 py-2.5 ${
                  hasValidReal && !reconcile.isPending
                    ? 'bg-primary'
                    : 'bg-gray-300 opacity-50 dark:bg-gray-700'
                }`}
                disabled={!hasValidReal || reconcile.isPending}
                onPress={() => {
                  setReconcileError(null);
                  reconcile.mutate();
                }}
              >
                <Text className="font-semibold text-on-primary">Ajustar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(CashbackScreen, 'El cashback');
