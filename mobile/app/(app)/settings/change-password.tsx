import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AxiosError } from 'axios';
import { useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { useAuth } from '@/hooks/useAuth';
import { notifyDialog } from '@/lib/dialog';
import { AppInput } from '@/components/ui/AppInput';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function ChangePasswordScreen() {
  const router = useRouter();
  const { logout } = useAuth();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      authApi.changePassword({
        current_password: current,
        new_password: next,
      }),
    onSuccess: async () => {
      // El servidor ya cerró todas las sesiones (pendientes conservados).
      await logout({ force: true });
      await notifyDialog(
        'Contraseña actualizada',
        'Inicia sesión con tu nueva contraseña.',
      );
      router.replace('/login');
    },
    onError: (e) => {
      const status = (e as AxiosError).response?.status;
      setError(
        status === 401
          ? 'La contraseña actual es incorrecta.'
          : 'No se pudo cambiar la contraseña.',
      );
    },
  });

  function onSubmit() {
    if (next.length < 12) {
      return setError('La nueva contraseña debe tener al menos 12 caracteres');
    }
    if (next !== confirm) {
      return setError('Las contraseñas no coinciden');
    }
    setError('');
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-6">
      <View className="mb-4">
        <AppInput
          label="Contraseña actual"
          credential="password"
          value={current}
          onChangeText={setCurrent}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Nueva contraseña"
          placeholder="Mínimo 12 caracteres"
          credential="new-password"
          value={next}
          onChangeText={setNext}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Confirmar nueva contraseña"
          credential="new-password"
          value={confirm}
          onChangeText={setConfirm}
        />
      </View>

      <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
        <Text className="text-xs text-gray-500 dark:text-gray-400">
          Al cambiar tu contraseña, se cerrará la sesión en todos los
          dispositivos.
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
            Cambiar contraseña
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(ChangePasswordScreen, 'Cambiar la contraseña');
