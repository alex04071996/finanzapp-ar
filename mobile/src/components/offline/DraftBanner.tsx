import { Text, View } from 'react-native';
import type { PendingDraft } from '@/offline/usePendingDraft';

// Fase 6-3: aviso del modo edición de un pendiente en los formularios.
export function DraftBanner({ draft }: { draft: PendingDraft | null }) {
  if (!draft) return null;
  const review = draft.op.status === 'por_revisar';
  return (
    <View className="mb-4 rounded-lg border border-warning/40 bg-yellow-50 px-3 py-2 dark:bg-yellow-900/20">
      <Text className="text-sm font-medium text-gray-800 dark:text-gray-100">
        {review ? 'Corrigiendo un registro por revisar' : 'Editando un registro pendiente'}
      </Text>
      <Text className="mt-0.5 text-xs text-gray-600 dark:text-gray-300">
        Al guardar, queda en la cola y se envía con una clave nueva.
      </Text>
    </View>
  );
}
