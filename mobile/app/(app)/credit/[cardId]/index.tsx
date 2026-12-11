import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
// Expo 57/58: `Swipeable` (legacy) desaparece en gesture-handler 3; mismo uso con la versión de Reanimated.
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AxiosError } from 'axios';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { creditApi } from '@/api/endpoints/credit';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency, formatDate, formatDateRange } from '@/lib/format';
import { alertDialog, confirmDialog, notifyDialog } from '@/lib/dialog';
import { AppCard } from '@/components/ui/AppCard';
import { AmountText } from '@/components/ui/AmountText';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import { TransactionItem } from '@/components/credit/TransactionItem';
import { CycleAdjustments } from '@/components/credit/CycleAdjustments';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import type { NearCutoffAssignment } from '@finanzapp/contracts';
import {
  enqueueRegistration,
  newIdempotencyKey,
  replaceRegistration,
  submitRegistration,
  useOfflineData,
  usePendings,
  type Registration,
} from '@/offline/runtime';
import { accountsFromBundle } from '@/offline/selectors';
import {
  accountDeltaCents,
  accountShortfallWarning,
  cardDebtWithPendings,
  fromCents,
  mergeByDateDesc,
  paymentExceedsDebtWarning,
  toCents,
} from '@/offline/pendingEffects';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { PendingRow, WithPendings } from '@/components/offline/PendingRow';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { cardFromBundle, currentCycleFromBundle } from '@/offline/selectors';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { OfflineBanner, RequiresConnection } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Días entre hoy (local) y una fecha YYYY-MM-DD. Negativo si ya pasó.
function daysUntil(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const due = new Date(y, m - 1, d);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - now.getTime()) / 86_400_000);
}

type Assignment = 'previous' | 'current';

export default function CardDetailScreen() {
  const { cardId, pay, pendingId } = useLocalSearchParams<{ cardId: string; pay?: string; pendingId?: string }>();
  // Fase 6-3: pagos sin conexión, editar/corregir un pago pendiente (pay=1).
  const draft = usePendingDraft(pay === '1' ? pendingId : undefined);
  const { active } = usePendings();
  const payKey = useRef(newIdempotencyKey());
  const router = useRouter();
  const headerStyles = useHeaderStyles();
  const qc = useQueryClient();

  const cycleKey = ['credit', 'cards', cardId, 'cycle'];

  // Fase 6-2: sin servidor, tarjeta y ciclo actual (con compras y planes a
  // meses) salen del paquete guardado; las acciones solo en línea se bloquean.
  const { offline, bundle, updatedAt } = useOfflineData();
  const cardQ = useQuery({
    queryKey: ['credit', 'cards', cardId],
    queryFn: () => creditApi.getCard(cardId),
    enabled: !offline,
  });
  const cycleQ = useQuery({
    queryKey: cycleKey,
    queryFn: () => creditApi.getCurrentCycle(cardId),
    enabled: !offline,
  });
  const onlineOnly = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) =>
    offline ? alertDialog('Requiere conexión', 'Esta acción solo está disponible en línea.') : fn(...a);

  // ── Estado: pago ──
  const [showPay, setShowPay] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState<string | null>(null);
  const [payError, setPayError] = useState('');

  // ── Estado: asignación near-cutoff ──
  const [assign, setAssign] = useState<Record<string, Assignment>>({});

  const accountsQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNTS,
    queryFn: debitApi.getAccounts,
    enabled: showPay && !offline,
  });

  const payRegistration = (): Registration => ({
    type: 'card_payment',
    endpoint: `/api/credit/cards/${cardId}/payment`,
    body: { amount_paid: Number(payAmount), debit_account_id: payAccountId as string },
  });

  const deleteTx = useMutation({
    mutationFn: (id: string) => creditApi.deleteTransaction(id),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
    },
  });

  // En línea con Idempotency-Key; sin respuesta → pendiente con la misma clave.
  const payMutation = useMutation({
    mutationFn: () => submitRegistration(payKey.current, payRegistration()),
    onSuccess: (r) => {
      setShowPay(false);
      if (r.queued) {
        notifyDialog('Pago pendiente', 'No hubo respuesta del servidor: quedó guardado y se enviará al volver la conexión.');
        return;
      }
      void afterOperation(); // Fase 8b-1: refresco centralizado
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo registrar el pago';
      setPayError(String(msg));
    },
  });

  const resolveMutation = useMutation({
    mutationFn: (assignments: NearCutoffAssignment[]) =>
      creditApi.resolveNearCutoff(cardId, assignments),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      notifyDialog('Compras asignadas', 'Se guardó tu confirmación ✓');
    },
    onError: () =>
      alertDialog('Error', 'No se pudo guardar la asignación de compras.'),
  });

  async function confirmDeleteTx(id: string, description: string) {
    const ok = await confirmDialog('Eliminar gasto', `¿Eliminar "${description}"?`);
    if (ok) deleteTx.mutate(id);
  }

  // Editar / corregir un pago pendiente: abre el modal precargado una vez.
  // Fix C1: TODOS los hooks van antes de los `return` tempranos de abajo
  // (spinner / error). Declarados después, el primer render sin caché tenía 2
  // hooks menos y al llegar los datos React lanzaba "Rendered more hooks…".
  const draftOpened = useRef(false);
  useEffect(() => {
    if (!draft || draftOpened.current) return;
    draftOpened.current = true;
    setPayAmount(draftStr(draft, 'amount_paid'));
    setPayAccountId(draftStr(draft, 'debit_account_id') || null);
    setPayError('');
    setShowPay(true);
  }, [draft]);

  const cardData = offline && bundle ? cardFromBundle(bundle, cardId) : cardQ.data;
  const cycleData = offline && bundle ? currentCycleFromBundle(bundle, cardId) : cycleQ.data;
  if (!offline && (cardQ.isLoading || cycleQ.isLoading))
    return <LoadingSpinner message="Cargando tarjeta…" />;
  if (!cardData || !cycleData)
    return (
      <ErrorView
        message={offline ? 'Sin conexión: esta tarjeta no está en los datos guardados' : 'No se pudo cargar la tarjeta'}
        onRetry={() => {
          cardQ.refetch();
          cycleQ.refetch();
        }}
      />
    );

  const card = cardData;
  const cycle = cycleData;
  const transactions = cycle.transactions ?? [];
  const installmentPlans = cycle.active_installment_plans ?? [];
  const nearCutoff = cycle.near_cutoff_transactions ?? [];

  const prevDebt = Number(cycle.deuda_ciclo_anterior) > 0;
  const totalDebt = Number(cycle.deuda_total) > 0;

  // Monto sugerido: la deuda del ciclo anterior si existe; si no, la del ciclo
  // actual (adelanto). El usuario puede editarlo (pago parcial sigue OK).
  const montoSugerido = prevDebt ? cycle.deuda_ciclo_anterior : cycle.deuda_ciclo_actual;
  const labelPago = prevDebt ? 'Pago del ciclo anterior' : 'Adelanto al ciclo actual';

  function openPayModal() {
    payKey.current = newIdempotencyKey();
    setPayAmount(montoSugerido);
    setPayAccountId(null);
    setPayError('');
    setShowPay(true);
  }

  function confirmAssignment() {
    const assignments: NearCutoffAssignment[] = nearCutoff.map((t) => ({
      transaction_id: t.id,
      action:
        (assign[t.id] ?? 'previous') === 'current'
          ? 'move_to_current'
          : 'keep_previous',
    }));
    resolveMutation.mutate(assignments);
  }

  async function submitPayment() {
    if (!(Number(payAmount) > 0)) {
      setPayError('El monto debe ser mayor a 0');
      return;
    }
    if (!payAccountId) {
      setPayError('Selecciona una cuenta de débito');
      return;
    }
    const queueing = offline || !!draft;
    if (!queueing && Number(payAmount) > Number(cycle.deuda_total)) {
      setPayError(
        `El monto no puede superar la deuda total (${formatCurrency(cycle.deuda_total)})`,
      );
      return;
    }
    setPayError('');
    if (queueing) {
      // Avisos SIN bloqueo: caché MENOS pendientes (el real puede diferir).
      const acc = payAccounts.find((a) => a.id === payAccountId);
      const warns = [
        paymentExceedsDebtWarning(cycle, active, cardId, Number(payAmount), draft?.op.id),
        acc ? accountShortfallWarning(acc.total_balance, active, acc.id, Number(payAmount), draft?.op.id) : null,
      ].filter(Boolean);
      if (warns.length > 0) {
        const ok = await confirmDialog('Revisa el pago', warns.join('\n\n'), {
          confirmText: 'Guardar de todos modos',
          cancelText: 'Revisar',
          destructive: false,
        });
        if (!ok) return;
      }
      try {
        if (draft) await replaceRegistration(draft.op.id, payRegistration());
        else await enqueueRegistration(payKey.current, payRegistration());
        setShowPay(false);
        if (draft) router.setParams({ pay: undefined, pendingId: undefined });
      } catch (e) {
        setPayError((e as Error).message);
      }
      return;
    }
    payMutation.mutate();
  }

  // Línea de vencimiento del ciclo anterior.
  const dueDays = cycle.ciclo_anterior_payment_due
    ? daysUntil(cycle.ciclo_anterior_payment_due)
    : null;
  let dueLabel = '';
  let dueColor = 'text-gray-500 dark:text-gray-400';
  if (dueDays !== null) {
    if (dueDays < 0) {
      dueLabel = `⚠️ Venció hace ${Math.abs(dueDays)} día(s)`;
      dueColor = 'text-danger';
    } else if (dueDays === 0) {
      dueLabel = '⚠️ Vence hoy';
      dueColor = 'text-danger';
    } else if (dueDays <= 7) {
      dueLabel = `⚠️ Vence en ${dueDays} día(s)`;
      dueColor = 'text-warning';
    } else {
      dueLabel = `Vence en ${dueDays} día(s)`;
      dueColor = 'text-gray-500 dark:text-gray-400';
    }
  }

  // Cuentas para pagar: en línea del servidor; sin conexión, de la caché.
  const payAccounts = offline && bundle ? accountsFromBundle(bundle) : (accountsQ.data ?? []);
  const principals = payAccounts.filter((a) => !a.is_sub_account);
  // "Con pendientes" de la tarjeta (decisión b: debajo del confirmado).
  const projected = cardDebtWithPendings(cycle, active, cardId);
  const cardPendings = active.filter((p) => p.cardId === cardId);

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <Stack.Screen
        options={{
          title: card.name,
          ...headerStyles,
          headerRight: () => (
            <View className="flex-row items-center">
              <SyncIndicator />
              {offline ? null : (
                <TouchableOpacity
                  onPress={() =>
                    router.push({
                      pathname: '/credit/[cardId]/edit',
                      params: { cardId },
                    })
                  }
                  accessibilityLabel="Editar tarjeta"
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
      <ScrollView contentContainerClassName="p-4 pb-12">
        {/* ── SECCIÓN 1: deuda del ciclo anterior ── */}
        {prevDebt ? (
          <AppCard className="mb-3 border-2 border-danger">
            <Text className="text-xs font-semibold uppercase text-danger">
              Deuda del ciclo anterior
            </Text>
            <View className="mt-1">
              <AmountText amount={cycle.deuda_ciclo_anterior} size="xl" negative />
              <WithPendings confirmed={cycle.deuda_ciclo_anterior} projected={projected.deuda_ciclo_anterior} />
            </View>
            {cycle.ciclo_anterior_payment_due ? (
              <View className="mt-2">
                <Text className="text-sm text-gray-600 dark:text-gray-300">
                  Pago: {formatDate(cycle.ciclo_anterior_payment_due)}
                </Text>
                {dueLabel ? (
                  <Text className={`mt-0.5 text-sm font-medium ${dueColor}`}>
                    {dueLabel}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </AppCard>
        ) : null}

        {/* ── SECCIÓN 2: botón realizar pago ── */}
        {totalDebt ? (
          <View className="mb-3">
            <TouchableOpacity
              className="rounded-2xl bg-primary py-4"
              activeOpacity={0.85}
              onPress={openPayModal}
            >
              <Text className="text-center text-base font-bold text-on-primary">
                💳 {offline ? 'Registrar pago (sin conexión)' : 'Realizar pago'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* ── SECCIÓN 3: ciclo actual ── */}
        <AppCard>
          <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
            Ciclo actual
          </Text>
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Del {formatDateRange(cycle.start_date, cycle.end_date)}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Próximo pago: {formatDate(cycle.payment_due)}
          </Text>
          <View className="mt-3">
            <AmountText amount={cycle.deuda_ciclo_actual} size="lg" />
            <WithPendings confirmed={cycle.deuda_ciclo_actual} projected={projected.deuda_ciclo_actual} />
          </View>
          <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Acumulado en este ciclo
          </Text>
        </AppCard>

        {/* ── Link a historial de ciclos (Fix M2) ── */}
        {offline ? (
          <View className="mt-2 self-start px-1 py-2">
            <RequiresConnection text="Historial de ciclos: requiere conexión" />
          </View>
        ) : (
        <TouchableOpacity
          className="mt-2 self-start px-1 py-2"
          activeOpacity={0.6}
          onPress={() =>
            router.push({
              pathname: '/credit/[cardId]/cycles',
              params: { cardId },
            })
          }
        >
          <Text className="text-sm font-medium text-accent">
            Ver historial de ciclos →
          </Text>
        </TouchableOpacity>
        )}

        {/* ── SECCIÓN 4: verificar compras al corte ── */}
        {nearCutoff.length > 0 ? (
          <AppCard className="mt-3 border-2 border-warning">
            <Text className="text-xs font-semibold uppercase text-warning">
              ⚠️ Verificar compras al corte
            </Text>
            <Text className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              Estas compras pueden pertenecer al ciclo anterior o al actual.
              Confirma cuál es correcto.
            </Text>
            {nearCutoff.map((t) => {
              const val: Assignment = assign[t.id] ?? 'previous';
              return (
                <View
                  key={t.id}
                  className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700"
                >
                  <Text
                    className="text-base text-gray-900 dark:text-gray-100"
                    numberOfLines={1}
                  >
                    {t.description}
                  </Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    {formatCurrency(t.amount)} · {formatDate(t.transaction_date)}
                  </Text>
                  <View className="mt-2 flex-row gap-x-2">
                    <TouchableOpacity
                      className={`flex-1 rounded-lg border py-2 ${val === 'previous' ? 'border-primary bg-primary/10' : 'border-control bg-white dark:bg-gray-800'}`}
                      onPress={() =>
                        setAssign((m) => ({ ...m, [t.id]: 'previous' }))
                      }
                    >
                      <Text
                        className={`text-center text-sm ${val === 'previous' ? 'font-semibold text-accent' : 'text-gray-600 dark:text-gray-300'}`}
                      >
                        {val === 'previous' ? '◉' : '○'} Ciclo anterior
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      className={`flex-1 rounded-lg border py-2 ${val === 'current' ? 'border-primary bg-primary/10' : 'border-control bg-white dark:bg-gray-800'}`}
                      onPress={() =>
                        setAssign((m) => ({ ...m, [t.id]: 'current' }))
                      }
                    >
                      <Text
                        className={`text-center text-sm ${val === 'current' ? 'font-semibold text-accent' : 'text-gray-600 dark:text-gray-300'}`}
                      >
                        {val === 'current' ? '◉' : '○'} Ciclo actual
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
            <TouchableOpacity
              className="mt-4 rounded-lg bg-primary py-3"
              disabled={resolveMutation.isPending}
              onPress={onlineOnly(confirmAssignment)}
            >
              {resolveMutation.isPending ? (
                <ActivityIndicator className="text-on-primary" />
              ) : (
                <Text className="text-center font-semibold text-on-primary">
                  Confirmar asignación
                </Text>
              )}
            </TouchableOpacity>
          </AppCard>
        ) : null}

        {/* ── SECCIÓN 5: gastos del ciclo actual ── */}
        <SectionHeader
          title="Gastos del ciclo"
          action={{
            label: '+ Agregar',
            onPress: () =>
              router.push({
                pathname: '/credit/[cardId]/transactions/new',
                params: { cardId },
              }),
          }}
        />
        {transactions.length === 0 && cardPendings.length === 0 ? (
          <AppCard>
            <View className="items-center py-6">
              <Text className="text-3xl">🛒</Text>
              <Text className="mt-2 text-gray-500 dark:text-gray-400">
                Sin gastos en este ciclo
              </Text>
            </View>
          </AppCard>
        ) : (
          <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
            {mergeByDateDesc(transactions, (t) => t.transaction_date, cardPendings).map((m) =>
              m.kind === 'pending' ? (
                <PendingRow key={m.p.op.id} p={m.p} router={router} />
              ) : (
              ((t) => (
              <Swipeable
                key={t.id}
                renderRightActions={() => (
                  <TouchableOpacity
                    className="items-center justify-center bg-danger-fill px-6"
                    onPress={onlineOnly(() => confirmDeleteTx(t.id, t.description))}
                  >
                    <Text className="font-semibold text-white">Eliminar</Text>
                  </TouchableOpacity>
                )}
              >
                <TransactionItem transaction={t} />
              </Swipeable>
              ))(m.item)
              ),
            )}
          </View>
        )}

        {/* Fase 5: ajustes con el banco del ciclo actual (como la web). */}
        {offline ? null : <CycleAdjustments cardId={cardId} cycleId={cycle.id} />}

        {/* ── SECCIÓN 6: planes a meses activos (de la tarjeta, Fix M1) ── */}
        {installmentPlans.length > 0 ? (
          <>
            <SectionHeader title="Planes a meses activos" />
            <AppCard>
              <Text className="mb-2 text-base text-gray-900 dark:text-gray-100">
                📅 {installmentPlans.length} plan(es) a meses activo(s)
              </Text>
              {installmentPlans.map((p) => (
                <View
                  key={p.id}
                  className="flex-row items-center justify-between border-t border-gray-100 py-2 dark:border-gray-700"
                >
                  <View className="flex-1 pr-2">
                    <Text
                      className="text-sm text-gray-900 dark:text-gray-100"
                      numberOfLines={1}
                    >
                      {p.description}
                    </Text>
                    <Text className="text-xs text-gray-500 dark:text-gray-400">
                      Cuota {p.installments_paid + 1} de {p.total_installments}
                    </Text>
                  </View>
                  <View className="items-end pl-2">
                    <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {formatCurrency(p.installment_amount)}/mes
                    </Text>
                    <Text className="text-xs text-gray-400 dark:text-gray-500">
                      de {formatCurrency(p.amount)}
                    </Text>
                  </View>
                </View>
              ))}
            </AppCard>
          </>
        ) : null}

        {/* ── SECCIÓN 7: cashback ── */}
        {Number(card.cashback_balance) > 0 ? (
          <TouchableOpacity
            className="mt-3"
            activeOpacity={0.7}
            onPress={onlineOnly(() =>
              router.push({
                pathname: '/credit/[cardId]/cashback',
                params: { cardId },
              }),
            )}
          >
            <AppCard>
              <Text className="text-base text-gray-900 dark:text-gray-100">
                💸 Cashback acumulado: {formatCurrency(card.cashback_balance)}
              </Text>
              <Text className="mt-1 text-sm text-accent">
                Ver historial y redimir →
              </Text>
            </AppCard>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      {/* ── Modal de pago ── */}
      <Modal visible={showPay} transparent animationType="fade">
        <View className="flex-1 items-center justify-center bg-black/40 px-6">
          <View className="w-full rounded-2xl bg-white p-5 dark:bg-gray-800">
            <Text className="mb-3 text-lg font-bold text-gray-900 dark:text-gray-100">
              Realizar pago
            </Text>

            {Number(cycle.deuda_ciclo_anterior) > 0 ? (
              <Text className="text-sm text-gray-600 dark:text-gray-300">
                Ciclo anterior: {formatCurrency(cycle.deuda_ciclo_anterior)}
              </Text>
            ) : null}
            {Number(cycle.deuda_ciclo_actual) > 0 ? (
              <Text className="text-sm text-gray-600 dark:text-gray-300">
                Ciclo actual: {formatCurrency(cycle.deuda_ciclo_actual)}
              </Text>
            ) : null}
            <Text className="mb-3 mt-1 text-base font-bold text-gray-900 dark:text-gray-100">
              Total: {formatCurrency(cycle.deuda_total)}
            </Text>

            <View className="mb-3">
              <AppInput
                label={labelPago}
                placeholder="0.00"
                keyboardType="decimal-pad"
                value={payAmount}
                onChangeText={setPayAmount}
              />
              <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {prevDebt
                  ? `Primero se aplica al ciclo anterior (${formatCurrency(cycle.deuda_ciclo_anterior)}). El excedente se adelanta al ciclo actual.`
                  : 'Se aplica como adelanto al ciclo actual.'}
              </Text>
            </View>

            <Text className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">
              Cuenta de débito
            </Text>
            <DraftBanner draft={draft} />
            {offline ? (
              <Text className="mb-2 text-xs text-gray-600 dark:text-gray-300">
                Sin conexión: el pago queda pendiente y se envía al volver la conexión.
              </Text>
            ) : null}
            {accountsQ.isLoading && !offline ? (
              <ActivityIndicator className="text-primary" />
            ) : (
              principals.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  onPress={() => setPayAccountId(a.id)}
                  className={`mb-2 flex-row items-center justify-between rounded-lg border px-4 py-3 ${payAccountId === a.id ? 'border-primary bg-primary/10' : 'border-control bg-white dark:bg-gray-800'}`}
                >
                  <Text className="text-base text-gray-900 dark:text-gray-100">
                    {a.name}
                  </Text>
                  <View className="items-end">
                    <Text className="text-sm text-gray-500 dark:text-gray-400">
                      {formatCurrency(a.total_balance)}
                    </Text>
                    <WithPendings
                      confirmed={a.total_balance}
                      projected={fromCents(toCents(a.total_balance) + accountDeltaCents(active.filter((p) => p.op.id !== draft?.op.id), a.id))}
                    />
                  </View>
                </TouchableOpacity>
              ))
            )}

            {payError ? (
              <Text className="my-2 text-danger">{payError}</Text>
            ) : null}

            <View className="mt-2 flex-row gap-x-2">
              <TouchableOpacity
                className="flex-1 rounded-lg border border-control py-3"
                onPress={() => {
                  setShowPay(false);
                  if (draft) router.setParams({ pay: undefined, pendingId: undefined });
                }}
              >
                <Text className="text-center font-medium text-gray-700 dark:text-gray-300">
                  Cancelar
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 rounded-lg bg-primary py-3"
                disabled={payMutation.isPending}
                onPress={() => void submitPayment()}
              >
                {payMutation.isPending ? (
                  <ActivityIndicator className="text-on-primary" />
                ) : (
                  <Text className="text-center font-semibold text-on-primary">
                    Confirmar pago
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
