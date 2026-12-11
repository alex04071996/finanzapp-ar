import { Stack } from 'expo-router';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Configuración del servidor (solo nativo): pantalla full-screen sin header.
export default function ServerConfigLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
