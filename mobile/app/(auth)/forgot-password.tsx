import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => authApi.findRecovery(identifier.trim()),
    onSuccess: (res) => {
      router.push({
        pathname: '/forgot-password/verify',
        params: {
          recovery_token: res.recovery_token,
          q0: res.questions[0].question_text,
          q1: res.questions[1].question_text,
          q2: res.questions[2].question_text,
        },
      });
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo iniciar la recuperación.';
      setError(String(msg));
    },
  });

  function onSubmit() {
    if (!identifier.trim()) return setError('Ingresa tu usuario o correo');
    setError('');
    mutation.mutate();
  }

  return (
    <View className="flex-1 justify-center bg-white px-6 dark:bg-gray-900">
      <Text className="mb-1 text-center text-2xl font-bold text-accent">
        Recuperar contraseña
      </Text>
      <Text className="mb-6 text-center text-sm text-gray-500 dark:text-gray-400">
        Ingresa tu usuario o correo electrónico
      </Text>

      <View className="mb-4">
        <AppInput
          placeholder="Usuario o correo"
          credential="username"
          value={identifier}
          onChangeText={setIdentifier}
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
            Continuar →
          </Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity className="mt-4" onPress={() => router.replace('/login')}>
        <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
          Volver a iniciar sesión
        </Text>
      </TouchableOpacity>
    </View>
  );
}
