import { Text, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { serverEnvText, type ServerEnvView } from '@/lib/serverEnv';

// Fase 10a-1.1 — fila "Servidor" de Ajustes (solo lectura): URL guardada y
// entorno TAL COMO LO REPORTA el servidor. Sin conexión: el último valor
// conocido, marcado como tal. API anterior (sin `environment`): "Desconocido".
export function ServerInfo({ url, view }: { url: string | null; view: ServerEnvView }) {
  const { label, note } = serverEnvText(view);
  return (
    <AppCard>
      <Text className="text-xs text-gray-500 dark:text-gray-400">Servidor</Text>
      <Text className="mt-0.5 text-sm text-gray-800 dark:text-gray-100" selectable>
        {url ?? '—'}
      </Text>
      <View className="mt-2 flex-row flex-wrap items-center gap-x-2">
        <Text className="text-sm text-gray-700 dark:text-gray-300">Entorno:</Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-50" accessibilityLabel={`Entorno ${label}`}>
          {label}
        </Text>
      </View>
      {note ? <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{note}</Text> : null}
    </AppCard>
  );
}
