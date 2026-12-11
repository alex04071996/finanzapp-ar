import { useState, type ComponentType } from 'react';
import { Text, View } from 'react-native';
import { useSyncStore } from '@/offline/runtime';
import { formatAgo } from '@/offline/ago';
import { useNow } from '@/offline/useNow';

// Fase 6-2 — avisos del modo sin conexión.

// Pantallas alimentadas por la caché: "Sin conexión · Actualizado hace X".
export function OfflineBanner({ updatedAt }: { updatedAt: number | null }) {
  const now = useNow();
  return (
    <View
      accessibilityRole="summary"
      className="mx-4 mb-3 mt-2 rounded-lg border border-warning/40 bg-yellow-50 px-3 py-2 dark:bg-yellow-900/20"
    >
      <Text className="text-sm font-medium text-gray-800 dark:text-gray-100">
        Sin conexión{updatedAt ? ` · Actualizado ${formatAgo(updatedAt, now)}` : ''}
      </Text>
      <Text className="mt-0.5 text-xs text-gray-600 dark:text-gray-300">
        Muestras los últimos datos guardados. Se actualizan solos al volver la conexión.
      </Text>
    </View>
  );
}

export const REQUIRES_CONNECTION = 'Requiere conexión con el servidor';

// Texto bajo una acción deshabilitada sin conexión.
export function RequiresConnection({ text = REQUIRES_CONNECTION }: { text?: string }) {
  return <Text className="mt-1 text-center text-xs text-gray-500 dark:text-gray-400">{text}</Text>;
}

// Pantalla completa para acciones solo en línea (si se llega a ellas sin conexión).
export function OnlineOnlyScreen({ what }: { what: string }) {
  return (
    <View className="flex-1 items-center justify-center bg-surface px-8 dark:bg-gray-900">
      <Text className="text-4xl">📡</Text>
      <Text className="mt-3 text-center text-base font-semibold text-gray-900 dark:text-gray-100">{REQUIRES_CONNECTION}</Text>
      <Text className="mt-2 text-center text-sm text-gray-600 dark:text-gray-300">
        {what} solo está disponible en línea. Vuelve a intentarlo cuando el indicador diga «En línea».
      </Text>
    </View>
  );
}

// Bloque que sin conexión no se puede mostrar con datos exactos.
export function AvailableOnline({ label = 'Disponible en línea' }: { label?: string }) {
  return <Text className="text-sm text-gray-500 dark:text-gray-400">{label}</Text>;
}

// Pantallas solo en línea: si se ABREN sin conexión, muestran el aviso. Si la
// conexión se cae a mitad de un formulario, no se desmonta (se conserva lo
// escrito; guardar fallará como hasta ahora y se puede reintentar).
// `live` (pestañas, que no se desmontan): sigue el estado en todo momento.
export function withOnlineOnly<P extends object>(
  Screen: ComponentType<P>,
  what: string,
  opts: { live?: boolean } = {},
): ComponentType<P> {
  function OnlineOnlyGuard(props: P) {
    const [blockedAtOpen] = useState(() => useSyncStore.getState().connection === 'offline');
    const offlineNow = useSyncStore((s) => s.connection === 'offline');
    const blocked = opts.live ? offlineNow : blockedAtOpen;
    return blocked ? <OnlineOnlyScreen what={what} /> : <Screen {...props} />;
  }
  OnlineOnlyGuard.displayName = `OnlineOnly(${Screen.displayName ?? Screen.name ?? 'Screen'})`;
  return OnlineOnlyGuard;
}
