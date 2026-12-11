import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function RecoveryVerifyScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // pantalla sin header nativo
  const params = useLocalSearchParams<{
    recovery_token: string;
    q0: string;
    q1: string;
    q2: string;
  }>();
  const questions = [params.q0, params.q1, params.q2];

  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => authApi.verifyRecovery(params.recovery_token, answers),
    onSuccess: (res) => {
      router.push({
        pathname: '/forgot-password/reset',
        params: { reset_token: res.reset_token },
      });
    },
    onError: (e) => {
      const status = (e as AxiosError).response?.status;
      setError(
        status === 400
          ? 'Respuesta incorrecta. Verifica tus respuestas.'
          : 'No se pudo verificar. Intenta de nuevo.',
      );
    },
  });

  function onSubmit() {
    if (answers.some((a) => !a.trim())) {
      return setError('Responde las 3 preguntas');
    }
    setError('');
    mutation.mutate();
  }

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-gray-900"
      contentContainerClassName="p-6"
      contentContainerStyle={{ paddingTop: insets.top + 24 }}
    >
      <Text className="mb-1 text-center text-2xl font-bold text-accent">
        Responde tus preguntas
      </Text>
      <Text className="mb-6 text-center text-sm text-gray-500 dark:text-gray-400">
        Debes responder correctamente las 3 preguntas
      </Text>

      {questions.map((q, i) => (
        <View key={i} className="mb-4">
          <AppInput
            label={q}
            placeholder="Tu respuesta…"
            autoCapitalize="none"
            autoCorrect={false}
            value={answers[i]}
            onChangeText={(t) =>
              setAnswers((prev) => {
                const next = [...prev];
                next[i] = t;
                return next;
              })
            }
          />
        </View>
      ))}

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
            Verificar →
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
