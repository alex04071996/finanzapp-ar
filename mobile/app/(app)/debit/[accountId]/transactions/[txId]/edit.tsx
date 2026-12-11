import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { AppInput } from '@/components/ui/AppInput';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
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

// Los valores iniciales se reciben por params desde la lista (no hay GET de
// un movimiento individual; el usuario solo edita deposit/expense).
function EditDebitTransactionScreen() {
  const params = useLocalSearchParams<{
    accountId: string;
    txId: string;
    amount?: string;
    description?: string;
    transaction_date?: string;
    type?: string; // Fase 7a-1: deposit | expense (elige el grupo de categorías)
    category?: string;
  }>();
  const isDeposit = params.type === 'deposit';
  const accountId = params.accountId;
  const txId = params.txId;
  const router = useRouter();
  const qc = useQueryClient();

  const [amount, setAmount] = useState(params.amount ?? '');
  const [description, setDescription] = useState(params.description ?? '');
  const [date, setDate] = useState(params.transaction_date ?? '');
  const [expenseCat, setExpenseCat] = useState<TransactionCategory | null>(isExpenseCategory(params.category) ? params.category : null);
  const [incomeCat, setIncomeCat] = useState<IncomeCategory | null>(isIncomeCategory(params.category) ? params.category : null);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      debitApi.updateTransaction(txId, {
        amount: Number(amount),
        description: description.trim(),
        transaction_date: date,
        // Fase 7a-1: null quita la categoría. Sin `type` (navegación vieja) no se toca.
        ...(params.type ? { category: (isDeposit ? incomeCat : expenseCat) ?? null } : {}),
      }),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.back();
    },
    onError: (e) => {
      const err = e as AxiosError<{ message?: string }>;
      const status = err.response?.status;
      const apiMsg = err.response?.data?.message;
      if (status === 403) {
        setError(
          apiMsg && apiMsg.includes('periodo')
            ? 'No se puede editar: el movimiento pertenece a un periodo mensual cerrado.'
            : 'Este tipo de movimiento no se puede editar.',
        );
      } else {
        setError(String(apiMsg ?? 'No se pudo guardar el movimiento'));
      }
    },
  });

  function validate(): string | null {
    if (!(Number(amount) > 0)) return 'El monto debe ser mayor a 0';
    if (!description.trim()) return 'La descripción es obligatoria';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Fecha inválida (YYYY-MM-DD)';
    return null;
  }

  function onSubmit() {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError('');
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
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

      {params.type === 'expense' ? (
        <CategoryChips options={EXPENSE_CATEGORY_OPTIONS} value={expenseCat} onChange={setExpenseCat} />
      ) : isDeposit ? (
        <CategoryChips options={INCOME_CATEGORY_OPTIONS} value={incomeCat} onChange={setIncomeCat} />
      ) : null}

      <View className="mb-4">
        <AppInput
          label="Fecha (YYYY-MM-DD)"
          autoCapitalize="none"
          value={date}
          onChangeText={setDate}
        />
      </View>

      <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
        <Text className="text-xs text-gray-500 dark:text-gray-400">
          Si cambias el monto, el saldo de la cuenta se ajustará por la
          diferencia.
        </Text>
      </View>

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
            Guardar cambios
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(EditDebitTransactionScreen, 'Editar un movimiento');
