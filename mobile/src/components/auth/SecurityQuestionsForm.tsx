import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { SECURITY_QUESTIONS } from '@/constants/security-questions';
import type { SecurityQuestionSetup } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';

const ALL_INDICES = SECURITY_QUESTIONS.map((_, i) => i);

// Formulario reutilizable: 3 selectores tipo acordeón (sin repetir pregunta) +
// 3 respuestas. Usado en el registro (paso 2) y en ajustes. El padre maneja la
// mutación (onSubmit) y puede pasar un error del API (errorMessage).
export function SecurityQuestionsForm({
  onSubmit,
  submitLabel,
  isPending = false,
  errorMessage = '',
}: {
  onSubmit: (questions: SecurityQuestionSetup[]) => void;
  submitLabel: string;
  isPending?: boolean;
  errorMessage?: string;
}) {
  const [selected, setSelected] = useState<(number | null)[]>([
    null,
    null,
    null,
  ]);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const [localError, setLocalError] = useState('');

  function selectQuestion(slot: number, index: number) {
    setSelected((prev) => {
      const next = [...prev];
      next[slot] = index;
      return next;
    });
    setOpenSlot(null);
  }

  function submit() {
    if (selected.some((s) => s === null)) {
      return setLocalError('Selecciona las 3 preguntas');
    }
    if (answers.some((a) => !a.trim())) {
      return setLocalError('Responde las 3 preguntas');
    }
    setLocalError('');
    onSubmit(
      selected.map((idx, i) => ({
        question_index: idx as number,
        answer: answers[i].trim(),
      })),
    );
  }

  const error = localError || errorMessage;

  return (
    <View>
      {[0, 1, 2].map((slot) => {
        const takenByOthers = selected.filter(
          (s, i) => i !== slot && s !== null,
        ) as number[];
        const available = ALL_INDICES.filter((i) => !takenByOthers.includes(i));
        const current = selected[slot];

        return (
          <View key={slot} className="mb-4">
            <Text className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">
              Pregunta {slot + 1}
            </Text>
            <TouchableOpacity
              className="rounded-lg border border-control px-4 py-3"
              onPress={() => setOpenSlot(openSlot === slot ? null : slot)}
            >
              <Text
                className={
                  current === null
                    ? 'text-gray-400 dark:text-gray-500'
                    : 'text-gray-900 dark:text-gray-100'
                }
              >
                {current === null
                  ? 'Seleccionar pregunta…'
                  : SECURITY_QUESTIONS[current]}
              </Text>
            </TouchableOpacity>

            {openSlot === slot ? (
              <View className="mt-1 overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700">
                {available.map((i) => (
                  <TouchableOpacity
                    key={i}
                    className={`border-b border-gray-100 px-4 py-3 dark:border-gray-700 ${i === current ? 'bg-primary/10' : 'bg-white dark:bg-gray-800'}`}
                    onPress={() => selectQuestion(slot, i)}
                  >
                    <Text
                      className={`text-sm ${i === current ? 'font-semibold text-gray-900 dark:text-gray-100' : 'text-gray-700 dark:text-gray-300'}`}
                    >
                      {SECURITY_QUESTIONS[i]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            <View className="mt-2">
              <AppInput
                placeholder="Tu respuesta…"
                autoCapitalize="none"
                autoCorrect={false}
                value={answers[slot]}
                onChangeText={(t) =>
                  setAnswers((prev) => {
                    const next = [...prev];
                    next[slot] = t;
                    return next;
                  })
                }
              />
            </View>
          </View>
        );
      })}

      <AppCard className="mb-4 border-2 border-warning">
        <Text className="text-sm text-warning">
          ⚠️ Las respuestas no distinguen mayúsculas. Guárdalas en un lugar
          seguro: las necesitarás si olvidas tu contraseña.
        </Text>
      </AppCard>

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={submit}
        disabled={isPending}
      >
        {isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            {submitLabel}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
}
