import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { notifyDialog } from '@/lib/dialog';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function RecoveryResetScreen() {
  const router = useRouter();
  const { reset_token } = useLocalSearchParams<{ reset_token: string }>();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);

  const mutation = useMutation({
    mutationFn: () => authApi.resetPassword(reset_token, password),
    onSuccess: async () => {
      await notifyDialog(
        '¡Listo!',
        'Tu contraseña fue actualizada. Inicia sesión.',
        'Iniciar sesión',
      );
      router.replace('/login');
    },
    onError: (e) => {
      const status = (e as AxiosError).response?.status;
      if (status === 400) {
        setExpired(true);
        setError('Token expirado. Inicia el proceso nuevamente.');
      } else {
        setError('No se pudo actualizar la contraseña. Intenta de nuevo.');
      }
    },
  });

  function onSubmit() {
    if (password.length < 12) {
      return setError('La contraseña debe tener al menos 12 caracteres');
    }
    if (password !== confirm) {
      return setError('Las contraseñas no coinciden');
    }
    setError('');
    mutation.mutate();
  }

  return (
    <View className="flex-1 justify-center bg-white px-6 dark:bg-gray-900">
      <Text className="mb-6 text-center text-2xl font-bold text-accent">
        Nueva contraseña
      </Text>

      <View className="mb-4">
        <AppInput
          placeholder="Nueva contraseña"
          credential="new-password"
          value={password}
          onChangeText={setPassword}
        />
      </View>
      <View className="mb-4">
        <AppInput
          placeholder="Confirmar contraseña"
          credential="new-password"
          value={confirm}
          onChangeText={setConfirm}
        />
      </View>

      {error ? (
        <Text className="mb-4 text-center text-danger">{error}</Text>
      ) : null}

      {expired ? (
        <TouchableOpacity
          className="rounded-lg border border-primary py-3 dark:border-gray-600"
          onPress={() => router.replace('/login')}
        >
          <Text className="text-center text-base font-semibold text-accent">
            Volver al inicio
          </Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          className="rounded-lg bg-primary py-3"
          onPress={onSubmit}
          disabled={mutation.isPending}
        >
          {mutation.isPending ? (
            <ActivityIndicator className="text-on-primary" />
          ) : (
            <Text className="text-center text-base font-semibold text-on-primary">
              Guardar contraseña
            </Text>
          )}
        </TouchableOpacity>
      )}
    </View>
  );
}
