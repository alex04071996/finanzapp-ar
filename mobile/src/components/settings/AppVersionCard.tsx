import { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { appVersion } from '@/lib/errorReporting';
import { TEST_ERROR_NAME } from '@/offline/clientErrors';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — versión de la app + error de prueba oculto: 7 toques en la versión
// muestran "Provocar error de prueba". Al pulsarlo, esta tarjeta lanza un error
// al dibujarse: el error boundary de Ajustes muestra "Algo salió mal", el error
// se guarda (origen "test") y se ve en la web (Ajustes → Errores de la app)
// tras sincronizar. No toca datos.
// ─────────────────────────────────────────────────────────────────────────

const TAPS_TO_UNLOCK = 7;

function Boom(): never {
  const e = new Error('Error de prueba provocado desde Ajustes');
  e.name = TEST_ERROR_NAME;
  throw e;
}

export function AppVersionCard() {
  const [taps, setTaps] = useState(0);
  const [boom, setBoom] = useState(false);
  const unlocked = taps >= TAPS_TO_UNLOCK;

  return (
    <AppCard>
      {boom ? <Boom /> : null}
      <TouchableOpacity onPress={() => setTaps((n) => n + 1)} activeOpacity={0.8} accessibilityLabel={`Versión ${appVersion()}`}>
        <Text className="text-sm text-gray-700 dark:text-gray-300">Versión: {appVersion()}</Text>
        <Text className="mt-1 text-xs text-gray-400 dark:text-gray-500">FinanzApp — Uso personal</Text>
      </TouchableOpacity>
      {unlocked ? (
        <View className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Prueba del registro de errores: la pantalla mostrará "Algo salió mal" y el error se enviará al servidor al sincronizar.
          </Text>
          <TouchableOpacity
            className="mt-2 min-h-11 justify-center rounded-lg border border-warning px-3"
            onPress={() => setBoom(true)}
            accessibilityRole="button"
          >
            <Text className="text-center text-sm font-semibold text-warning">Provocar error de prueba</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </AppCard>
  );
}
