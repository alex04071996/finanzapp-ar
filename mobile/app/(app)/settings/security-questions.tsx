import { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { QUERY_KEYS } from '@/constants/config';
import { notifyDialog } from '@/lib/dialog';
import { AppCard } from '@/components/ui/AppCard';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SecurityQuestionsForm } from '@/components/auth/SecurityQuestionsForm';
import type { SecurityQuestionSetup } from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function SecurityQuestionsScreen() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);

  const statusQ = useQuery({
    queryKey: QUERY_KEYS.SECURITY_QUESTIONS_STATUS,
    queryFn: authApi.getSecurityQuestionsStatus,
  });
  const questionsQ = useQuery({
    queryKey: QUERY_KEYS.SECURITY_QUESTIONS,
    queryFn: authApi.getSecurityQuestions,
  });

  const mutation = useMutation({
    mutationFn: (questions: SecurityQuestionSetup[]) =>
      authApi.setupSecurityQuestions(questions),
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.SECURITY_QUESTIONS });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.SECURITY_QUESTIONS_STATUS });
      setEditing(false);
      await notifyDialog('✓', 'Preguntas guardadas correctamente.');
    },
  });

  if (statusQ.isLoading || questionsQ.isLoading) {
    return <LoadingSpinner message="Cargando…" />;
  }

  const configured = statusQ.data?.configured ?? false;
  const questions = questionsQ.data ?? [];
  const showForm = !configured || editing;

  return (
    <ScrollView className="flex-1 bg-surface dark:bg-gray-900" contentContainerClassName="p-4">
      {configured ? (
        <AppCard className="mb-4 border-2 border-success">
          <Text className="text-sm font-semibold text-success">
            ✓ Preguntas configuradas
          </Text>
        </AppCard>
      ) : (
        <AppCard className="mb-4 border-2 border-warning">
          <Text className="mb-1 text-sm font-semibold text-warning">
            ⚠️ Sin preguntas configuradas
          </Text>
          <Text className="text-sm text-gray-600 dark:text-gray-300">
            Configura preguntas de seguridad para poder recuperar tu cuenta si
            olvidas tu contraseña.
          </Text>
        </AppCard>
      )}

      {configured && !editing ? (
        <>
          <AppCard className="mb-4">
            <Text className="mb-2 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
              Tus preguntas actuales
            </Text>
            {questions.map((q, i) => (
              <Text
                key={q.question_index}
                className="border-t border-gray-100 py-2 text-sm text-gray-900 dark:border-gray-700 dark:text-gray-100"
              >
                {i + 1}. {q.question_text}
              </Text>
            ))}
          </AppCard>
          <TouchableOpacity
            className="rounded-lg border border-primary py-3 dark:border-gray-600"
            onPress={() => setEditing(true)}
          >
            <Text className="text-center font-semibold text-accent">
              Actualizar preguntas
            </Text>
          </TouchableOpacity>
        </>
      ) : null}

      {showForm ? (
        <View>
          {configured && editing ? (
            <Text className="mb-3 text-sm text-warning">
              Esto reemplazará tus preguntas actuales.
            </Text>
          ) : null}
          <SecurityQuestionsForm
            submitLabel="Guardar preguntas"
            isPending={mutation.isPending}
            onSubmit={(qs) => mutation.mutate(qs)}
          />
          {configured && editing ? (
            <TouchableOpacity
              className="mt-3 py-2"
              onPress={() => setEditing(false)}
            >
              <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
                Cancelar
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(SecurityQuestionsScreen, 'Las preguntas de seguridad');
