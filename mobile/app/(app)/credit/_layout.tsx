import { Stack } from 'expo-router';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// La lista es la raíz de la pila: si se entra profundo o se reinicia la pila,
// 'index' queda debajo → atrás baja a la lista antes de salir del tab.
// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Stack del tab Crédito: lista → detalle → (transacción / cierre / cashback / edición).
export default function CreditLayout() {
  const headerStyles = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...headerStyles, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Crédito' }} />
      <Stack.Screen name="new" options={{ title: 'Nueva tarjeta' }} />
      <Stack.Screen name="[cardId]/index" options={{ title: 'Tarjeta' }} />
      <Stack.Screen name="[cardId]/edit" options={{ title: 'Editar tarjeta' }} />
      <Stack.Screen
        name="[cardId]/transactions/new"
        options={{ title: 'Nuevo gasto', presentation: 'modal' }}
      />
      <Stack.Screen name="[cardId]/cashback" options={{ title: 'Cashback' }} />
      <Stack.Screen name="[cardId]/cycles/index" options={{ title: 'Historial' }} />
      <Stack.Screen
        name="[cardId]/cycles/[cycleId]/index"
        options={{ title: 'Detalle de ciclo' }}
      />
    </Stack>
  );
}
