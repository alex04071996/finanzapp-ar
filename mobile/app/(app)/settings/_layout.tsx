import { Stack } from 'expo-router';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// La lista (index) es la raíz de la pila (ver credit/_layout).
// Expo 58: `anchor` reemplaza a `initialRouteName` (el botón atrás desde un detalle vuelve a `index`).
export const unstable_settings = { anchor: 'index' };

// Stack de Ajustes: index (lista) → perfil / contraseña / preguntas / códigos.
// Así las sub-pantallas tienen botón [←] que vuelve a Ajustes (no al Inicio).
export default function SettingsLayout() {
  const hs = useHeaderStyles();
  return (
    <Stack screenOptions={{ ...hs, headerRight: () => <SyncIndicator /> }}>
      <Stack.Screen name="index" options={{ title: 'Ajustes' }} />
      <Stack.Screen name="pending" options={{ title: 'Pendientes' }} />
      <Stack.Screen name="profile" options={{ title: 'Editar perfil' }} />
      <Stack.Screen
        name="change-password"
        options={{ title: 'Cambiar contraseña' }}
      />
      <Stack.Screen
        name="security-questions"
        options={{ title: 'Preguntas de seguridad' }}
      />
      <Stack.Screen
        name="invitation-codes"
        options={{ title: 'Códigos de invitación' }}
      />
    </Stack>
  );
}
