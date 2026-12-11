import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServerStore } from '@/stores/server.store';

// Franja "DESARROLLO" (Paso 0.7; Fase 10a-1.1): se muestra cuando el SERVIDOR
// reporta environment = 'dev' en /api/health (sin conexión, el último valor
// conocido de ese servidor). Ya no depende del build: el APK es el mismo para prod
// y dev. En prod, con una API anterior o con un valor desconocido: nada.
// Respeta el inset superior (edge-to-edge SDK 56, coherente con Fix 1.1); en
// web insets.top === 0. Colores inline para no depender de la config de Tailwind.
export function DevBanner() {
  const insets = useSafeAreaInsets();
  const environment = useServerStore((st) => st.environment);
  if (environment !== 'dev') return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel="Entorno de desarrollo"
      style={{ backgroundColor: '#f59e0b', paddingTop: insets.top }}
    >
      <Text
        style={{
          paddingVertical: 3,
          textAlign: 'center',
          fontSize: 11,
          fontWeight: '700',
          letterSpacing: 1,
          color: '#451a03',
        }}
      >
        ⚠️ DESARROLLO
      </Text>
    </View>
  );
}
