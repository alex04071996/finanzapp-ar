import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { FREQUENCY_OPTIONS } from '@/components/debit/frequency';
import { AppInput } from '@/components/ui/AppInput';
import type { AccountType, PaymentFrequency } from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function NewAccountScreen() {
  const router = useRouter();
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('cash');
  const [initialBalance, setInitialBalance] = useState('');
  const [annualRate, setAnnualRate] = useState('');
  const [frequency, setFrequency] = useState<PaymentFrequency | null>(null);
  const [weekdaysOnly, setWeekdaysOnly] = useState(false);
  const [capAmount, setCapAmount] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      debitApi.createAccount({
        name: name.trim(),
        type,
        initial_balance: Number(initialBalance || '0'),
        investment_config:
          type === 'investment'
            ? {
                annual_rate: Number(annualRate),
                payment_frequency: frequency as PaymentFrequency,
                weekdays_only: weekdaysOnly,
                cap_amount: capAmount ? Number(capAmount) : undefined,
              }
            : undefined,
      }),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.back();
    },
    onError: () => setError('No se pudo crear la cuenta'),
  });

  function onSubmit() {
    const n = name.trim();
    if (!n) return setError('El nombre es obligatorio');
    if (n.length > 100) return setError('El nombre no puede superar 100 caracteres');
    if (initialBalance && Number(initialBalance) < 0)
      return setError('El saldo inicial no puede ser negativo');
    if (type === 'investment') {
      if (!(Number(annualRate) > 0))
        return setError('La tasa anual debe ser mayor a 0');
      if (!frequency) return setError('Selecciona la frecuencia de rendimiento');
    }
    setError('');
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <View className="mb-4">
        <AppInput
          label="Nombre"
          placeholder="Ej. BBVA Débito"
          maxLength={100}
          value={name}
          onChangeText={setName}
        />
      </View>

      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        Tipo
      </Text>
      <View className="mb-4 flex-row gap-x-2">
        {(['cash', 'investment'] as const).map((t) => (
          <TouchableOpacity
            key={t}
            onPress={() => setType(t)}
            className={`flex-1 items-center rounded-lg border py-3 ${type === t ? 'border-primary bg-primary' : 'border-control bg-white dark:bg-gray-700'}`}
          >
            <Text
              className={`font-semibold ${type === t ? 'text-on-primary' : 'text-gray-700 dark:text-gray-300'}`}
            >
              {t === 'cash' ? '💵 Efectivo' : '📈 Ahorro con rendimiento'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View className="mb-4">
        <AppInput
          label="Saldo inicial"
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={initialBalance}
          onChangeText={setInitialBalance}
        />
      </View>

      {type === 'investment' ? (
        <View className="mb-4 rounded-xl bg-surface p-3 dark:bg-gray-900">
          <View className="mb-4">
            <AppInput
              label="Tasa anual (%)"
              placeholder="13.0"
              keyboardType="decimal-pad"
              value={annualRate}
              onChangeText={setAnnualRate}
            />
          </View>

          <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
            Frecuencia de rendimiento
          </Text>
          <View className="mb-4 flex-row flex-wrap gap-2">
            {FREQUENCY_OPTIONS.map((o) => (
              <TouchableOpacity
                key={o.value}
                onPress={() => setFrequency(o.value)}
                className={`rounded-lg border px-3 py-2 ${frequency === o.value ? 'border-primary bg-primary' : 'border-control bg-white dark:bg-gray-700'}`}
              >
                <Text
                  className={`text-sm font-medium ${frequency === o.value ? 'text-on-primary' : 'text-gray-700 dark:text-gray-300'}`}
                >
                  {o.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View className="mb-4 flex-row items-center justify-between">
            <Text className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Solo días hábiles
            </Text>
            <Switch value={weekdaysOnly} onValueChange={setWeekdaysOnly} />
          </View>

          <View className="mb-1">
            <AppInput
              label="Tope (opcional)"
              placeholder="Sin tope"
              keyboardType="decimal-pad"
              value={capAmount}
              onChangeText={setCapAmount}
            />
          </View>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Si el saldo supera este monto, los rendimientos adicionales irán a un
            excedente automáticamente.
          </Text>
        </View>
      ) : null}

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className="mb-8 rounded-lg bg-primary py-3"
        onPress={onSubmit}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Guardar cuenta
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(NewAccountScreen, 'Agregar una cuenta');
