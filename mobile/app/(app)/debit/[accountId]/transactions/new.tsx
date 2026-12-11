import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { accountFromBundle } from '@/offline/selectors';
import { enqueueRegistration, newIdempotencyKey, replaceRegistration, submitRegistration, useOfflineData, usePendings, type Registration } from '@/offline/runtime';
import { accountDeltaCents, accountShortfallWarning, fromCents, toCents } from '@/offline/pendingEffects';
import { budgetNoticeFor, useBudget } from '@/offline/useBudget';
import { notifyDialog } from '@/lib/dialog';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { confirmDialog } from '@/lib/dialog';
import { formatCurrency } from '@/lib/format';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { AppInput } from '@/components/ui/AppInput';
import { CategoryChips } from '@/components/ui/CategoryChips';
import {
  EXPENSE_CATEGORY_OPTIONS,
  INCOME_CATEGORY_OPTIONS,
  isExpenseCategory,
  isIncomeCategory,
  type IncomeCategory,
  type TransactionCategory,
} from '@/constants/categories';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

type TxType = 'deposit' | 'expense';

export default function NewDebitTransactionScreen() {
  const { accountId, pendingId } = useLocalSearchParams<{ accountId: string; pendingId?: string }>();
  // Fase 6-3: editar un pendiente / corregir un "por revisar" (precargado).
  const draft = usePendingDraft(pendingId);
  const { active } = usePendings();
  const router = useRouter();
  const qc = useQueryClient();
  // Fase 6-2: "sin conexión" = el servidor no responde (health), no la red del SO.
  const { offline, bundle } = useOfflineData();
  // Una clave por formulario: viaja como Idempotency-Key y, si la respuesta se
  // pierde, el pendiente se encola con la MISMA (el servidor no lo duplica).
  const idemKey = useRef(newIdempotencyKey()).current;

  // Fase 8a-2: aviso de presupuesto al registrar un gasto (no bloquea; con la
  // caché + los pendientes sin enviar, también sin conexión).
  const budget = useBudget();
  const budgetNotice = useRef<string | null>(null);
  function showBudgetNotice() {
    if (budgetNotice.current) notifyDialog('Aviso de presupuesto', `${budgetNotice.current}\n\nEs solo un aviso: el registro se guardó.`);
    budgetNotice.current = null;
  }

  const accountQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNT(accountId),
    queryFn: () => debitApi.getAccount(accountId),
    enabled: !offline,
  });

  const [type, setType] = useState<TxType>(draft?.body.type === 'expense' ? 'expense' : 'deposit');
  const [amount, setAmount] = useState(draftStr(draft, 'amount'));
  const [description, setDescription] = useState(draftStr(draft, 'description'));
  const [date, setDate] = useState(draftStr(draft, 'transaction_date', todayLocal()));
  // Fase 7a-1: categoría de gasto o de ingreso según el tipo (también sin conexión).
  const draftCat = draft?.body.category;
  const [expenseCat, setExpenseCat] = useState<TransactionCategory | null>(isExpenseCategory(draftCat) ? draftCat : null);
  const [incomeCat, setIncomeCat] = useState<IncomeCategory | null>(isIncomeCategory(draftCat) ? draftCat : null);
  const category = type === 'expense' ? expenseCat : incomeCat;
  const [error, setError] = useState('');
  const [offlineBanner, setOfflineBanner] = useState(false);

  const registration = (): Registration => ({
    type: type === 'deposit' ? 'debit_deposit' : 'debit_expense',
    endpoint: '/api/debit/transactions',
    body: {
      account_id: accountId,
      type,
      amount: Number(amount),
      description: description.trim(),
      transaction_date: date,
      ...(category ? { category } : {}),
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
      const data = (e as AxiosError<{ code?: string; message?: unknown }>).response?.data;
      setError(
        data?.code === 'INSUFFICIENT_FUNDS'
          ? 'Saldo insuficiente en esta cuenta.'
          : typeof data?.message === 'string'
            ? data.message
            : 'No se pudo registrar el movimiento',
      );
    },
  });

  if (accountQ.isLoading && !offline) return <LoadingSpinner message="Cargando…" />;

  const account = offline && bundle ? accountFromBundle(bundle, accountId) : accountQ.data;
  // Fase 6-3: saldo confirmado y, sin conexión, la caché MENOS los pendientes
  // (sin contar el que se edita).
  const others = active.filter((p) => p.op.id !== draft?.op.id);
  const confirmed = Number(account?.total_balance ?? 0);
  const balance = offline ? Number(fromCents(toCents(confirmed) + accountDeltaCents(others, accountId))) : confirmed;
  const amountNum = Number(amount);
  const projected =
    type === 'deposit' ? balance + (amountNum || 0) : balance - (amountNum || 0);
  const overspend = type === 'expense' && amountNum > balance;

  function validate(): string | null {
    if (!(amountNum > 0)) return 'El monto debe ser mayor a 0';
    if (!description.trim()) return 'La descripción es obligatoria';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Fecha inválida (YYYY-MM-DD)';
    return null;
  }

  async function onSubmit() {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError('');
    budgetNotice.current = draft || !(type === 'expense') ? null : budgetNoticeFor(budget.data, active, { category: category ?? null, amount: amountNum, date });

    // Aviso sin bloqueo (el saldo real puede diferir de la caché).
    if ((offline || draft) && type === 'expense' && account) {
      const warn = accountShortfallWarning(account.total_balance, active, accountId, amountNum, draft?.op.id);
      if (warn && !(await confirmDialog('Saldo posiblemente insuficiente', warn, { confirmText: 'Guardar de todos modos', cancelText: 'Revisar', destructive: false }))) {
        return;
      }
    }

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

      {/* Selector de tipo */}
      <View className="mb-4 flex-row gap-x-2">
        <TouchableOpacity
          onPress={() => setType('deposit')}
          className={`flex-1 items-center rounded-lg border-2 py-3 ${type === 'deposit' ? 'border-success bg-green-50 dark:bg-green-900/40 dark:border-green-700' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'}`}
        >
          <Text
            className={`font-semibold ${type === 'deposit' ? 'text-success' : 'text-gray-500 dark:text-gray-400'}`}
          >
            ▲ Depósito
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setType('expense')}
          className={`flex-1 items-center rounded-lg border-2 py-3 ${type === 'expense' ? 'border-danger bg-red-50 dark:bg-red-900/40 dark:border-red-700' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'}`}
        >
          <Text
            className={`font-semibold ${type === 'expense' ? 'text-danger' : 'text-gray-500 dark:text-gray-400'}`}
          >
            ▼ Gasto
          </Text>
        </TouchableOpacity>
      </View>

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
          placeholder="Ej. Salario / Supermercado"
          maxLength={255}
          value={description}
          onChangeText={setDescription}
        />
      </View>

      {type === 'expense' ? (
        <CategoryChips options={EXPENSE_CATEGORY_OPTIONS} value={expenseCat} onChange={setExpenseCat} />
      ) : (
        <CategoryChips options={INCOME_CATEGORY_OPTIONS} value={incomeCat} onChange={setIncomeCat} />
      )}

      <View className="mb-4">
        <AppInput
          label="Fecha (YYYY-MM-DD)"
          autoCapitalize="none"
          value={date}
          onChangeText={setDate}
        />
      </View>

      {amountNum > 0 ? (
        <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
          <Text className="text-sm text-gray-600 dark:text-gray-300">
            {offline ? 'Saldo guardado con pendientes' : 'Saldo actual'} {formatCurrency(balance)} → {formatCurrency(projected)}
          </Text>
          {overspend ? (
            <Text className="mt-1 text-sm text-danger">
              ⚠️ El monto supera el saldo disponible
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
            Guardar movimiento
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
