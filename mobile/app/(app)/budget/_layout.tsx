import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Fase 8a-2 — presupuesto del mes (solo lectura; se gestiona en la web).
export default function BudgetLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Presupuesto del mes' }} />
    </Stack>
  );
}
