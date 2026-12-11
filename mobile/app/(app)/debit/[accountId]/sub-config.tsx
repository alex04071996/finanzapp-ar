import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { FREQUENCY_OPTIONS } from '@/components/debit/frequency';
import { formatCurrency } from '@/lib/format';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import type { PaymentFrequency } from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function SubConfigScreen() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const accountQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNT(accountId),
    queryFn: () => debitApi.getAccount(accountId),
  });

  const [annualRate, setAnnualRate] = useState('');
  const [frequency, setFrequency] = useState<PaymentFrequency>('daily');
  const [weekdaysOnly, setWeekdaysOnly] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  const sub = accountQ.data?.sub_account ?? null;

  useEffect(() => {
    if (sub && !ready) {
      if (sub.annual_rate) setAnnualRate(String(Number(sub.annual_rate)));
      setReady(true);
    }
  }, [sub, ready]);

  const mutation = useMutation({
    mutationFn: () =>
      debitApi.updateInvestmentConfig(sub!.id, {
        annual_rate: Number(annualRate),
        payment_frequency: frequency,
        weekdays_only: weekdaysOnly,
      }),
    onSuccess: async () => {
      // Invalida todo (la pantalla de detalle sigue montada en el Stack y se
      // vuelve a pedir; las demás, al volver a mostrarse).
      await afterOperation(); // Fase 8b-1: refresco centralizado
      router.back();
    },
    onError: () => setError('No se pudo guardar la configuración'),
  });

  if (accountQ.isLoading) return <LoadingSpinner message="Cargando…" />;
  if (accountQ.isError || !accountQ.data)
    return (
      <ErrorView message="No se pudo cargar la cuenta" onRetry={() => accountQ.refetch()} />
    );

  // Sin sub-apartado: no hay nada que configurar.
  if (!sub)
    return (
      <Redirect href={{ pathname: '/debit/[accountId]', params: { accountId } }} />
    );

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <Text className="text-lg font-bold text-gray-900 dark:text-gray-100">
        Excedente de {accountQ.data.name}
      </Text>
      <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Saldo actual: {formatCurrency(sub.current_balance)}
      </Text>

      <View className="my-4 rounded-lg bg-blue-50 px-3 py-2 dark:bg-blue-950">
        <Text className="text-sm text-accent">
          Este dinero excede el tope de tu cuenta. Asígnale un porcentaje de
          rendimiento.
        </Text>
      </View>

      <View className="mb-4">
        <AppInput
          label="Tasa anual (%)"
          placeholder="5.0"
          keyboardType="decimal-pad"
          value={annualRate}
          onChangeText={setAnnualRate}
        />
      </View>

      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        Frecuencia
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

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={() => {
          if (!(Number(annualRate) > 0))
            return setError('La tasa anual debe ser mayor a 0');
          setError('');
          mutation.mutate();
        }}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center font-semibold text-on-primary">
            Guardar configuración
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(SubConfigScreen, 'Configurar el excedente');
