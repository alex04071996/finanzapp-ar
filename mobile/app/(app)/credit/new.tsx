import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { creditApi } from '@/api/endpoints/credit';
import { QUERY_KEYS } from '@/constants/config';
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

function NewCardScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [cutOff, setCutOff] = useState(1);
  const [paymentDue, setPaymentDue] = useState(1);
  const [reminder, setReminder] = useState<1 | 2 | 3>(2);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      creditApi.createCard({
        name: name.trim(),
        cut_off_day: cutOff,
        payment_due_day: paymentDue,
        reminder_days_before: reminder,
      }),
    onSuccess: () => {
      void afterOperation(); // Fase 8b-1: refresco centralizado
      router.back();
    },
    onError: () => setError('No se pudo crear la tarjeta'),
  });

  function onSubmit() {
    setError('');
    const n = name.trim();
    if (!n) {
      setError('El nombre es obligatorio');
      return;
    }
    if (n.length > 50) {
      setError('El nombre no puede superar 50 caracteres');
      return;
    }
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <View className="mb-4">
        <AppInput
          label="Nombre"
          placeholder="Ej. Tarjeta Oro BBVA"
          maxLength={50}
          value={name}
          onChangeText={setName}
        />
      </View>

      <DaySelector label="Día de corte" value={cutOff} onChange={setCutOff} />
      <DaySelector
        label="Día límite de pago"
        value={paymentDue}
        onChange={setPaymentDue}
      />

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
            Guardar
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(NewCardScreen, 'Agregar una tarjeta');
