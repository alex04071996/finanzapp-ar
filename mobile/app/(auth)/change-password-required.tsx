import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AxiosError } from 'axios';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { useAuthStore } from '@/stores/auth.store';
import { QUERY_KEYS } from '@/constants/config';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Pantalla de primer uso: reemplaza el dashboard mientras el usuario tenga la
// contraseña inicial (password_is_default === true). El (app)/_layout redirige
// aquí; al cambiarla, se invalida la config y se vuelve al dashboard.
export default function ChangePasswordRequiredScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const refreshUser = useAuthStore((s) => s.refreshUser);

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      // Sin current_password: el backend lo omite cuando password_is_default.
      authApi.changePassword({ new_password: password }),
    onSuccess: async () => {
      await refreshUser();
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.INSTANCE_CONFIG });
      router.replace('/');
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string | string[] }>).response?.data
          ?.message ?? 'No se pudo cambiar la contraseña. Intenta de nuevo.';
      setError(Array.isArray(msg) ? msg[0] : msg);
    },
  });

  function onSubmit() {
    setError('');
    if (password.length < 12) {
      setError('La contraseña debe tener al menos 12 caracteres.');
      return;
    }
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    mutation.mutate();
  }

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-gray-900"
      contentContainerClassName="flex-grow justify-center px-6 py-10"
    >
      <Text className="mb-2 text-center text-2xl font-bold text-gray-900 dark:text-gray-100">
        Configura tu contraseña
      </Text>
      <Text className="mb-8 text-center text-base text-gray-600 dark:text-gray-300">
        Por seguridad, debes cambiar la contraseña inicial antes de continuar.
      </Text>

      <View className="mb-4">
        <AppInput
          label="Nueva contraseña"
          placeholder="Mínimo 12 caracteres"
          credential="new-password"
          value={password}
          onChangeText={setPassword}
        />
      </View>
      <View className="mb-4">
        <AppInput
          label="Confirmar contraseña"
          placeholder="Repite la contraseña"
          credential="new-password"
          value={confirm}
          onChangeText={setConfirm}
        />
      </View>

      {error ? (
        <Text className="mb-4 text-center text-danger">{error}</Text>
      ) : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onSubmit}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Guardar y continuar
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
