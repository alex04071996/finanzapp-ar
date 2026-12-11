import { useEffect, useState } from 'react';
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
import { creditApi } from '@/api/endpoints/credit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency } from '@/lib/format';
import { alertDialog, confirmDialog } from '@/lib/dialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function DaySelector({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <View className="mb-4">
      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {DAYS.map((d) => (
          <TouchableOpacity
            key={d}
            onPress={() => onChange(d)}
            className={`mr-2 h-10 w-10 items-center justify-center rounded-full ${value === d ? 'bg-primary' : 'bg-gray-100 dark:bg-gray-700'}`}
          >
            <Text
              className={`font-semibold ${value === d ? 'text-on-primary' : 'text-gray-700 dark:text-gray-100'}`}
            >
              {d}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

function EditCardScreen() {
  const { cardId } = useLocalSearchParams<{ cardId: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const cardQ = useQuery({
    queryKey: ['credit', 'cards', cardId],
    queryFn: () => creditApi.getCard(cardId),
  });
  // Para el estado del botón de eliminar: no se puede borrar con deuda pendiente.
  const cycleQ = useQuery({
    queryKey: ['credit', 'cards', cardId, 'cycle'],
    queryFn: () => creditApi.getCurrentCycle(cardId),
    enabled: !!cardId,
  });
  const deudaTotal = cycleQ.data?.deuda_total ?? '0';
  const hasDebt = parseFloat(deudaTotal) > 0;

  const [name, setName] = useState('');
  const [cutOff, setCutOff] = useState(1);
  const [paymentDue, setPaymentDue] = useState(1);
  const [reminder, setReminder] = useState<1 | 2 | 3>(2);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (cardQ.data && !ready) {
      setName(cardQ.data.name);
      setCutOff(cardQ.data.cut_off_day);
      setPaymentDue(cardQ.data.payment_due_day);
      setReminder(cardQ.data.reminder_days_before as 1 | 2 | 3);
      setReady(true);
    }
  }, [cardQ.data, ready]);

  const mutation = useMutation({
    mutationFn: () =>
      creditApi.updateCard(cardId, {
        name: name.trim(),
        cut_off_day: cutOff,
        payment_due_day: paymentDue,
        reminder_days_before: reminder,
      }),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.back();
    },
    onError: () => setError('No se pudo actualizar la tarjeta'),
  });

  const deleteMutation = useMutation({
    mutationFn: () => creditApi.deleteCard(cardId),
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
            'No puedes eliminar esta tarjeta mientras tenga deuda pendiente.',
        );
      } else {
        alertDialog('Error', 'No se pudo eliminar la tarjeta.');
      }
    },
  });

  async function handleDelete() {
    const ok = await confirmDialog(
      '¿Eliminar tarjeta?',
      'Se eliminarán todos los ciclos, transacciones y cashback asociados. Esta acción no se puede deshacer.',
    );
    if (ok) deleteMutation.mutate();
  }

  if (cardQ.isLoading) return <LoadingSpinner message="Cargando…" />;
  if (cardQ.isError || !cardQ.data)
    return (
      <ErrorView message="No se pudo cargar la tarjeta" onRetry={() => cardQ.refetch()} />
    );

  function onSubmit() {
    const n = name.trim();
    if (!n) {
      setError('El nombre es obligatorio');
      return;
    }
    if (n.length > 50) {
      setError('El nombre no puede superar 50 caracteres');
      return;
    }
    setError('');
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <View className="mb-4">
        <AppInput label="Nombre" maxLength={50} value={name} onChangeText={setName} />
      </View>

      <DaySelector label="Día de corte" value={cutOff} onChange={setCutOff} />
      <DaySelector
        label="Día límite de pago"
        value={paymentDue}
        onChange={setPaymentDue}
      />

      <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
        <Text className="text-xs text-gray-500 dark:text-gray-400">
          ℹ️ Los cambios de fecha se aplicarán a partir del próximo ciclo
          automático. El ciclo actual no se verá afectado.
        </Text>
      </View>

      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        Días de recordatorio
      </Text>
      <View className="mb-4 flex-row gap-x-2">
        {([1, 2, 3] as const).map((r) => (
          <TouchableOpacity
            key={r}
            onPress={() => setReminder(r)}
            className={`flex-1 items-center rounded-lg border py-3 ${reminder === r ? 'border-primary bg-primary' : 'border-control bg-white dark:bg-gray-700'}`}
          >
            <Text
              className={`font-semibold ${reminder === r ? 'text-on-primary' : 'text-gray-700 dark:text-gray-300'}`}
            >
              {r} {r === 1 ? 'día' : 'días'}
            </Text>
          </TouchableOpacity>
        ))}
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

      {/* ── Separador + zona peligrosa ── */}
      <View className="my-6 border-t border-gray-200" />
      <TouchableOpacity
        className={`rounded-lg border border-danger py-3 ${hasDebt ? 'opacity-40' : ''}`}
        onPress={hasDebt ? undefined : handleDelete}
        disabled={hasDebt || deleteMutation.isPending}
      >
        {deleteMutation.isPending ? (
          <ActivityIndicator className="text-danger" />
        ) : (
          <Text className="text-center font-semibold text-danger">
            🗑 Eliminar tarjeta
          </Text>
        )}
      </TouchableOpacity>
      {hasDebt ? (
        <Text className="mt-2 text-center text-xs text-warning">
          ⚠️ Esta tarjeta tiene {formatCurrency(deudaTotal)} de deuda pendiente.
          Salda la deuda antes de eliminarla.
        </Text>
      ) : null}
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(EditCardScreen, 'Editar la tarjeta');
