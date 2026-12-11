import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Fase 8a-1 — "Por confirmar" (lista) → confirmación de una ocurrencia.
export default function RecurringLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Por confirmar' }} />
      <Stack.Screen name="confirm" options={{ title: 'Confirmar' }} />
      <Stack.Screen name="dividend" options={{ title: 'Dividendo' }} />
    </Stack>
  );
}
