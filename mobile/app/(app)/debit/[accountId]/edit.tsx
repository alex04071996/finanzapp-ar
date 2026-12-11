import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency } from '@/lib/format';
import { alertDialog, confirmDialog } from '@/lib/dialog';
import { FREQUENCY_OPTIONS } from '@/components/debit/frequency';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import type { PaymentFrequency } from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function EditAccountScreen() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const accountQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNT(accountId),
    queryFn: () => debitApi.getAccount(accountId),
  });

  const [name, setName] = useState('');
  const [annualRate, setAnnualRate] = useState('');
  const [frequency, setFrequency] = useState<PaymentFrequency>('daily');
  const [weekdaysOnly, setWeekdaysOnly] = useState(false);
  const [cap, setCap] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (accountQ.data && !ready) {
      setName(accountQ.data.name);
      const cfg = accountQ.data.investment_config;
      if (cfg) {
        setAnnualRate(String(Number(cfg.annual_rate)));
        setFrequency(cfg.payment_frequency);
        setWeekdaysOnly(cfg.weekdays_only);
        // null/'' = sin tope → campo vacío.
        setCap(cfg.cap_amount ? String(Number(cfg.cap_amount)) : '');
      }
      setReady(true);
    }
  }, [accountQ.data, ready]);

  // Refresco centralizado (Fase 8b-1): cuenta, lista, Inicio y presupuesto.
  const invalidate = async () => {
    await afterOperation(); // Fase 8b-1: refresco centralizado
  };

  const saveName = useMutation({
    mutationFn: () => debitApi.updateAccount(accountId, { name: name.trim() }),
    onSuccess: async () => {
      await invalidate();
      router.back();
    },
    onError: () => setError('No se pudo guardar el nombre'),
  });

  // Opción B: la config de inversión (tasa/frecuencia/días) va por
  // PATCH :id/investment-config (sin cambios), y el tope por PATCH :id
  // (su DTO es el único que acepta cap_amount). Dos llamadas, un botón.
  const saveConfig = useMutation({
    mutationFn: async () => {
      await debitApi.updateInvestmentConfig(accountId, {
        annual_rate: Number(annualRate),
        payment_frequency: frequency,
        weekdays_only: weekdaysOnly,
      });
      const capValue = cap.trim() === '' ? null : Number(cap.trim());
      await debitApi.updateAccount(accountId, {
        investment_config: { cap_amount: capValue },
      });
    },
    onSuccess: async () => {
      await invalidate();
      router.back();
    },
    onError: () => setError('No se pudo guardar la configuración'),
  });

  const deleteMutation = useMutation({
    mutationFn: () => debitApi.deleteAccount(accountId),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.dismissAll();
    },
    onError: (e) => {
      const err = e as AxiosError<{ message?: string }>;
      if (err.response?.status === 409) {
        alertDialog(
          'No se puede eliminar',
          err.response.data?.message ??
            'Esta cuenta tiene saldo disponible. Transfiere o retira el saldo antes de eliminarla.',
        );
      } else {
        alertDialog('Error', 'No se pudo eliminar la cuenta.');
      }
    },
  });

  async function handleDeleteAccount() {
    const ok = await confirmDialog(
      '¿Eliminar cuenta?',
      'Se eliminarán todos los movimientos asociados. Esta acción no se puede deshacer.',
    );
    if (ok) deleteMutation.mutate();
  }

  if (accountQ.isLoading) return <LoadingSpinner message="Cargando…" />;
  if (accountQ.isError || !accountQ.data)
    return (
      <ErrorView message="No se pudo cargar la cuenta" onRetry={() => accountQ.refetch()} />
    );

  const isInvestment = accountQ.data.type === 'investment';
  // No se puede eliminar con saldo (principal + excedente). total_balance ya
  // incluye ambos.
  const totalBalance = parseFloat(accountQ.data.total_balance ?? '0');
  const hasBalance = totalBalance > 0;

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <View className="mb-3">
        <AppInput
          label="Nombre"
          maxLength={100}
          value={name}
          onChangeText={setName}
        />
      </View>
      <TouchableOpacity
        className="mb-6 rounded-lg bg-primary py-3"
        onPress={() => {
          if (!name.trim()) return setError('El nombre es obligatorio');
          setError('');
          saveName.mutate();
        }}
        disabled={saveName.isPending}
      >
        {saveName.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center font-semibold text-on-primary">
            Guardar nombre
          </Text>
        )}
      </TouchableOpacity>

      {isInvestment ? (
        <View className="rounded-xl bg-surface p-3 dark:bg-gray-900">
          <Text className="mb-3 text-sm font-semibold uppercase text-gray-500 dark:text-gray-400">
            Ahorro con rendimiento
          </Text>

          <View className="mb-4">
            <AppInput
              label="Tasa anual (%)"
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

          <View className="mb-2">
            <AppInput
              label="Tope"
              placeholder="Sin tope (opcional)"
              keyboardType="decimal-pad"
              value={cap}
              onChangeText={setCap}
            />
          </View>
          <Text className="mb-4 text-xs text-gray-500 dark:text-gray-400">
            Cambiar el tope solo afecta depósitos futuros. El excedente
            existente en el sub-apartado no se mueve.
          </Text>

          <TouchableOpacity
            className="rounded-lg bg-primary py-3"
            onPress={() => {
              if (!(Number(annualRate) > 0))
                return setError('La tasa anual debe ser mayor a 0');
              if (cap.trim() !== '' && !(Number(cap.trim()) > 0))
                return setError('El tope debe ser mayor a 0');
              setError('');
              saveConfig.mutate();
            }}
            disabled={saveConfig.isPending}
          >
            {saveConfig.isPending ? (
              <ActivityIndicator className="text-on-primary" />
            ) : (
              <Text className="text-center font-semibold text-on-primary">
                Guardar configuración
              </Text>
            )}
          </TouchableOpacity>
        </View>
      ) : null}

      {error ? <Text className="mt-3 text-danger">{error}</Text> : null}

      {/* ── Separador + zona peligrosa ── */}
      <View className="my-6 border-t border-gray-200 dark:border-gray-700" />
      <TouchableOpacity
        className={`rounded-lg border border-danger py-3 ${hasBalance ? 'opacity-40' : ''}`}
        onPress={hasBalance ? undefined : handleDeleteAccount}
        disabled={hasBalance || deleteMutation.isPending}
      >
        {deleteMutation.isPending ? (
          <ActivityIndicator className="text-danger" />
        ) : (
          <Text className="text-center font-semibold text-danger">
            🗑 Eliminar cuenta
          </Text>
        )}
      </TouchableOpacity>
      {hasBalance ? (
        <Text className="mt-2 text-center text-xs text-warning">
          ⚠️ Esta cuenta tiene {formatCurrency(accountQ.data.total_balance)}{' '}
          disponible. Transfiere o retira el saldo antes de eliminarla.
        </Text>
      ) : null}
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(EditAccountScreen, 'Editar la cuenta');
