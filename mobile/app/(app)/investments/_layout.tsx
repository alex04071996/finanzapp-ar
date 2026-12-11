import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Fase 10a-1 — inversiones a plazo (solo lectura; se gestionan en la web). Fase 10a-2: inmuebles.
export default function InvestmentsLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Inversiones' }} />
      <Stack.Screen name="[id]" options={{ title: 'Inversión' }} />
      <Stack.Screen name="property/[id]" options={{ title: 'Inmueble' }} />
    </Stack>
  );
}
