import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Expo 58: `anchor` (el botón atrás desde un detalle o un formulario vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Fase 11-1 — ingresos extra: lista y detalle de solo lectura; registrar un cobro y la
// venta rápida (servicio o artículo; también sin conexión). Lo demás se gestiona en la web.
export default function IncomeLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Ingresos extra' }} />
      <Stack.Screen name="[id]" options={{ title: 'Trabajo' }} />
      <Stack.Screen name="pay" options={{ title: 'Registrar cobro' }} />
      <Stack.Screen name="sale" options={{ title: 'Venta rápida' }} />
    </Stack>
  );
}
