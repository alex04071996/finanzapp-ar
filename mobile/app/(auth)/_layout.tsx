import { Redirect, Stack, useSegments } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useServerStore } from '@/stores/server.store';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function AuthLayout() {
  const { isAuthenticated } = useAuth();
  const serverConfigured = useServerStore((s) => s.isConfigured);
  const segments = useSegments();

  // Server config (v1.2-D) va PRIMERO: sin servidor, a configurarlo.
  if (!serverConfigured) {
    return <Redirect href="/(server-config)" />;
  }
  // change-password-required es la única pantalla de auth que se muestra
  // ESTANDO autenticado (flujo de primer uso). Para el resto, un usuario
  // autenticado se redirige al dashboard.
  const onChangePasswordRequired =
    segments[segments.length - 1] === 'change-password-required';
  if (isAuthenticated && !onChangePasswordRequired) return <Redirect href="/" />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="register" />
      <Stack.Screen name="register/questions" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="forgot-password/verify" />
      <Stack.Screen name="forgot-password/reset" />
      <Stack.Screen name="change-password-required" />
    </Stack>
  );
}
