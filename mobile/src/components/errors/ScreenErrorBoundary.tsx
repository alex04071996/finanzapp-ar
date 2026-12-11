import { useEffect, useRef } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { router, useSegments, type ErrorBoundaryProps } from 'expo-router';
import { recordClientError } from '@/lib/errorReporting';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — error boundary de Expo Router. Cada archivo de ruta lo re-exporta
// (`export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary'`):
// un error al dibujar una pantalla muestra "Algo salió mal" en lugar de cerrar
// la app, y queda guardado (sin datos) para enviarse al servidor.
// También lo exporta app/_layout.tsx (raíz): ahí no hay proveedores (tema,
// QueryClient, SafeArea), por eso solo usa componentes básicos y estilos fijos.
// ─────────────────────────────────────────────────────────────────────────

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const segments = useSegments();
  const screen = segments.length ? segments.join('/') : 'raíz';
  const saved = useRef<Error | null>(null);

  useEffect(() => {
    if (saved.current === error) return;
    saved.current = error;
    void recordClientError(error, { screen, source: 'boundary', fatal: false });
  }, [error, screen]);

  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}
      className="bg-surface dark:bg-gray-900"
      accessibilityRole="alert"
    >
      <Text style={{ fontSize: 40 }}>⚠️</Text>
      <Text style={{ marginTop: 12, fontSize: 18, fontWeight: '700', textAlign: 'center' }} className="text-gray-900 dark:text-gray-100">
        Algo salió mal
      </Text>
      <Text style={{ marginTop: 6, fontSize: 14, textAlign: 'center' }} className="text-gray-600 dark:text-gray-300">
        Esta pantalla tuvo un error. Tus datos no se modificaron. El error quedó registrado y se enviará al sincronizar.
      </Text>
      <TouchableOpacity
        onPress={() => {
          // Vuelve al Inicio de forma explícita: en la raíz no hay pila a la que regresar.
          try {
            router.replace('/');
          } catch {
            void retry();
          }
        }}
        accessibilityRole="button"
        style={{ marginTop: 20, minHeight: 48, minWidth: 220, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 20 }}
        className="bg-primary"
      >
        <Text style={{ fontWeight: '700', textAlign: 'center', fontSize: 16 }} className="text-on-primary">
          Volver al inicio
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => void retry()}
        accessibilityRole="button"
        style={{ marginTop: 8, minHeight: 44, minWidth: 220, justifyContent: 'center', paddingHorizontal: 20 }}
      >
        <Text style={{ fontWeight: '600', textAlign: 'center', fontSize: 15 }} className="text-accent">
          Reintentar
        </Text>
      </TouchableOpacity>
    </View>
  );
}
