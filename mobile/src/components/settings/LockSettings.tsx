import { Switch, Text, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { deviceIsSecure, useLockStore } from '@/stores/lock.store';
import { getDbStatus } from '@/db/secureDb';

// Fase 5 — Ajustes → Seguridad: bloqueo con huella y estado del cifrado local.
export function LockSettings() {
  const { enabled, level, authenticating, setEnabled } = useLockStore();
  const secure = deviceIsSecure(level);
  const db = getDbStatus();

  return (
    <AppCard>
      <View className="min-h-12 flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <Text className="text-base font-medium text-gray-900 dark:text-gray-100">Pedir huella al abrir</Text>
          <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Al abrir la app y al volver tras 15 minutos o más. Respaldo: el PIN o patrón del teléfono.
          </Text>
        </View>
        <Switch
          value={enabled && secure}
          disabled={!secure || authenticating}
          onValueChange={(v) => void setEnabled(v)}
          accessibilityLabel="Pedir huella al abrir"
        />
      </View>
      {!secure && (
        <Text className="mt-2 rounded-lg bg-yellow-100 px-3 py-2 text-sm text-warning dark:bg-yellow-900/30">
          Tu teléfono no tiene bloqueo de pantalla, así que la app no se puede bloquear. Configura un PIN, patrón o
          huella en los ajustes de Android para proteger FinanzApp.
        </Text>
      )}
      <Text className="mt-3 text-xs text-gray-500 dark:text-gray-400">
        {db.encrypted
          ? 'Datos guardados en el teléfono (cola sin conexión): cifrados.'
          : `Cifrado de los datos locales pendiente${db.error ? `: ${db.error}` : ''}. Se reintenta al abrir la app.`}
      </Text>
      <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        La vista de apps recientes no muestra tus saldos; las capturas de pantalla siguen permitidas.
      </Text>
    </AppCard>
  );
}
