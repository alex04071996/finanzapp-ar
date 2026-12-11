import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Fase 9-1 — préstamos (solo lectura; se gestionan en la web).
export default function LoansLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Préstamos' }} />
      <Stack.Screen name="[id]" options={{ title: 'Préstamo' }} />
      <Stack.Screen name="given/[id]" options={{ title: 'Préstamo otorgado' }} />
    </Stack>
  );
}
