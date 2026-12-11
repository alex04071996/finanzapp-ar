import { Stack } from 'expo-router';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// La lista es la raíz de la pila (ver credit/_layout).
// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Stack del tab Débito: lista → detalle → (cuenta nueva / transferencia /
// movimiento / edición / config inversión / corte mensual).
export default function DebitLayout() {
  const headerStyles = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...headerStyles, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Débito' }} />
      <Stack.Screen name="new" options={{ title: 'Nueva cuenta' }} />
      <Stack.Screen name="transfer" options={{ title: 'Transferir' }} />
      <Stack.Screen name="period/close" options={{ title: 'Corte mensual' }} />
      <Stack.Screen name="period/history" options={{ title: 'Historial' }} />
      <Stack.Screen name="[accountId]/index" options={{ title: 'Cuenta' }} />
      <Stack.Screen name="[accountId]/edit" options={{ title: 'Editar cuenta' }} />
      <Stack.Screen
        name="[accountId]/sub-config"
        options={{ title: 'Configurar rendimiento' }}
      />
      <Stack.Screen
        name="[accountId]/transactions/new"
        options={{ title: 'Nuevo movimiento', presentation: 'modal' }}
      />
      <Stack.Screen
        name="[accountId]/transactions/[txId]/edit"
        options={{ title: 'Editar movimiento' }}
      />
    </Stack>
  );
}
