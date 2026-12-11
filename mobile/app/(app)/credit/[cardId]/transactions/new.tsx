import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/constants/config';
import { AxiosError } from 'axios';
import { enqueueRegistration, newIdempotencyKey, replaceRegistration, submitRegistration, useIsOffline, usePendings, type Registration } from '@/offline/runtime';
import { budgetNoticeFor, useBudget } from '@/offline/useBudget';
import { notifyDialog } from '@/lib/dialog';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { formatCurrency } from '@/lib/format';
import { AppInput } from '@/components/ui/AppInput';
import { CATEGORY_OPTIONS } from '@/constants/categories';
import { CategoryChips } from '@/components/ui/CategoryChips';
import type { TransactionCategory } from '@/constants/categories';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function NewTransactionScreen() {
  const { cardId, pendingId } = useLocalSearchParams<{ cardId: string; pendingId?: string }>();
  // Fase 6-3: editar un pendiente / corregir un "por revisar" (precargado).
  const draft = usePendingDraft(pendingId);
  const router = useRouter();
  const qc = useQueryClient();
  // Fase 6-2: "sin conexión" = el servidor no responde (health), no la red del SO.
  const offline = useIsOffline();
  // Una clave por formulario (Idempotency-Key); si la respuesta se pierde, el
  // pendiente se encola con la MISMA clave (el servidor no lo duplica).
  const idemKey = useRef(newIdempotencyKey()).current;

  // Fase 8a-2: aviso de presupuesto al registrar un gasto (no bloquea; con la
  // caché + los pendientes sin enviar, también sin conexión).
  const budget = useBudget();
  const { active: activeForBudget } = usePendings();
  const budgetNotice = useRef<string | null>(null);
  function showBudgetNotice() {
    if (budgetNotice.current) notifyDialog('Aviso de presupuesto', `${budgetNotice.current}\n\nEs solo un aviso: el registro se guardó.`);
    budgetNotice.current = null;
  }

  const [amount, setAmount] = useState(draftStr(draft, 'amount'));
  const [description, setDescription] = useState(draftStr(draft, 'description'));
  const [date, setDate] = useState(draftStr(draft, 'transaction_date', todayLocal()));
  const [isInstallment, setIsInstallment] = useState(draft?.body.is_installment === true);
  const [months, setMonths] = useState(draftStr(draft, 'total_installments'));
  const [hasCashback, setHasCashback] = useState(draft?.body.has_cashback === true);
  const [cashbackPct, setCashbackPct] = useState(draftStr(draft, 'cashback_percentage'));
  const [category, setCategory] = useState<TransactionCategory | null>(
    (draft?.body.category as TransactionCategory | undefined) ?? null,
  );
  const [error, setError] = useState('');
  const [offlineBanner, setOfflineBanner] = useState(false);

  const amountNum = Number(amount);
  const monthsNum = Number(months);
  const pctNum = Number(cashbackPct);

  const cuotaPreview =
    isInstallment && amountNum > 0 && monthsNum >= 2
      ? round2(amountNum / monthsNum)
      : null;
  const cashbackPreview =
    hasCashback && amountNum > 0 && pctNum > 0
      ? round2((amountNum * pctNum) / 100)
      : null;

  function validate(): string | null {
    if (!(amountNum > 0)) return 'El monto debe ser mayor a 0';
    if (!description.trim()) return 'La descripción es obligatoria';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Fecha inválida (YYYY-MM-DD)';
    if (isInstallment && !(monthsNum >= 2))
      return 'El número de meses debe ser ≥ 2';
    if (hasCashback && !(pctNum >= 0.01 && pctNum <= 100))
      return 'El porcentaje de cashback debe estar entre 0.01 y 100';
    return null;
  }

  // Mismo cuerpo en línea y en la cola (JSON: los undefined no viajan).
  const registration = (): Registration => ({
    type: 'credit_purchase',
    endpoint: '/api/credit/transactions',
    body: {
      card_id: cardId,
      transaction_date: date,
      amount: amountNum,
      description: description.trim(),
      is_installment: isInstallment,
      total_installments: isInstallment ? monthsNum : undefined,
      has_cashback: hasCashback,
      cashback_percentage: hasCashback ? pctNum : undefined,
      category: category ?? undefined,
    },
  });

  function queuedAndBack() {
    showBudgetNotice();
    setOfflineBanner(true);
    setTimeout(() => router.back(), 1500);
  }

  const mutation = useMutation({
    mutationFn: () => submitRegistration(idemKey, registration()),
    onSuccess: (r) => {
      if (r.queued) return queuedAndBack();
      void afterOperation(); // Fase 8b-1: refresco centralizado
      showBudgetNotice();
      router.back();
    },
    onError: (e) => {
      const message = (e as AxiosError<{ message?: unknown }>).response?.data?.message;
      setError(typeof message === 'string' ? message : 'No se pudo registrar el gasto');
    },
  });

  async function onSubmit() {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError('');
    budgetNotice.current = draft || !(true) ? null : budgetNoticeFor(budget.data, activeForBudget, { category: category ?? null, amount: amountNum, date });

    if (draft) {
      try {
        await replaceRegistration(draft.op.id, registration());
        router.back();
      } catch (e) {
        setError((e as Error).message);
      }
      return;
    }

    if (offline) {
      try {
        await enqueueRegistration(idemKey, registration());
        queuedAndBack();
      } catch (e) {
        setError(`No se pudo guardar sin conexión: ${(e as Error).message}`);
      }
      return;
    }

    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {offlineBanner ? (
        <View className="mb-4 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
          <Text className="text-sm text-warning">
            Sin conexión. Quedó guardado y se registrará al volver la conexión.
          </Text>
        </View>
      ) : null}

      <View className="mb-4">
        <AppInput
          label="Monto"
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Descripción"
          placeholder="Ej. Supermercado"
          maxLength={255}
          value={description}
          onChangeText={setDescription}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Fecha (YYYY-MM-DD)"
          placeholder="2026-06-13"
          autoCapitalize="none"
          value={date}
          onChangeText={setDate}
        />
      </View>

      <View className="mb-4 flex-row items-center justify-between">
        <Text className="text-sm font-medium text-gray-700 dark:text-gray-300">
          ¿Es a meses?
        </Text>
        <Switch value={isInstallment} onValueChange={setIsInstallment} />
      </View>
      {isInstallment ? (
        <View className="mb-4">
          <AppInput
            label="Número de meses"
            placeholder="6"
            keyboardType="number-pad"
            value={months}
            onChangeText={setMonths}
          />
        </View>
      ) : null}

      <View className="mb-4 flex-row items-center justify-between">
        <Text className="text-sm font-medium text-gray-700 dark:text-gray-300">
          ¿Tiene cashback?
        </Text>
        <Switch value={hasCashback} onValueChange={setHasCashback} />
      </View>
      {hasCashback ? (
        <View className="mb-4">
          <AppInput
            label="Porcentaje de cashback"
            placeholder="2.5"
            keyboardType="decimal-pad"
            value={cashbackPct}
            onChangeText={setCashbackPct}
          />
        </View>
      ) : null}

      <CategoryChips options={CATEGORY_OPTIONS} value={category} onChange={setCategory} />

      {cuotaPreview !== null || cashbackPreview !== null ? (
        <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
          {cuotaPreview !== null ? (
            <Text className="text-sm text-gray-600 dark:text-gray-300">
              Cuota mensual: {formatCurrency(cuotaPreview)}/mes durante{' '}
              {monthsNum} meses
            </Text>
          ) : null}
          {cashbackPreview !== null ? (
            <Text className="text-sm text-success">
              Cashback estimado: {formatCurrency(cashbackPreview)}
            </Text>
          ) : null}
        </View>
      ) : null}

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onSubmit}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Guardar gasto
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
