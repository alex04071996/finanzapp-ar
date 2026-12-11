import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AxiosError } from 'axios';
import { useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { useRegistrationStore } from '@/stores/registration.store';
import { notifyDialog } from '@/lib/dialog';
import { SecurityQuestionsForm } from '@/components/auth/SecurityQuestionsForm';
import type { SecurityQuestionSetup } from '@finanzapp/contracts';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function RegisterQuestionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // pantalla sin header nativo
  const data = useRegistrationStore();
  const [apiError, setApiError] = useState('');

  // Si el usuario llegó directo (store vacío), volver al paso 1.
  useEffect(() => {
    if (!data.username) router.replace('/register');
  }, [data.username, router]);

  const mutation = useMutation({
    mutationFn: (security_questions: SecurityQuestionSetup[]) =>
      authApi.register({
        username: data.username,
        password: data.password,
        confirm_password: data.password,
        full_name: data.full_name || undefined,
        email: data.email || undefined,
        invitation_code: data.invitation_code,
        security_questions,
      }),
    onSuccess: async () => {
      data.clearData();
      await notifyDialog(
        '¡Cuenta creada!',
        'Tu cuenta fue creada correctamente. Ahora puedes iniciar sesión.',
        'Iniciar sesión',
      );
      router.replace('/login');
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo crear la cuenta. Verifica los datos.';
      setApiError(String(msg));
    },
  });

  if (!data.username) return null;

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-gray-900"
      contentContainerClassName="p-6"
      contentContainerStyle={{ paddingTop: insets.top + 24 }}
    >
      <Text className="mb-1 text-center text-sm text-gray-500 dark:text-gray-400">
        Paso 2 de 2
      </Text>
      <Text className="mb-1 text-center text-2xl font-bold text-accent">
        Preguntas de seguridad
      </Text>
      <Text className="mb-5 text-center text-sm text-gray-500 dark:text-gray-400">
        Elige 3 preguntas y responde cada una.
      </Text>

      <SecurityQuestionsForm
        submitLabel="Crear cuenta"
        isPending={mutation.isPending}
        errorMessage={apiError}
        onSubmit={(qs) => {
          setApiError('');
          mutation.mutate(qs);
        }}
      />
    </ScrollView>
  );
}
