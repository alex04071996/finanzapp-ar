import '../global.css';
import '@/theme/interop'; // Fase 12-2: color del indicador de carga desde clases del tema
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View, useColorScheme as useSystemColorScheme } from 'react-native';
import { Stack, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme, vars } from 'nativewind';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DevBanner } from '@/components/DevBanner';
import { AppShield } from '@/components/security/AppShield';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useSyncStore } from '@/offline/runtime';
import { themeVars } from '@/theme/palette';
import { useServerStore } from '@/stores/server.store';
import { getAppDb } from '@/db/appDb';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';
import { installGlobalErrorHandler, setCurrentScreen } from '@/lib/errorReporting';

// Fix C1: manejador global de JS (guarda el error en la base local antes del
// manejador de React Native). Se instala al cargar el módulo raíz.
installGlobalErrorHandler();


export default function RootLayout() {
  const authLoading = useAuthStore((s) => s.isLoading);
  const initialize = useAuthStore((s) => s.initialize);

  const systemScheme = useSystemColorScheme(); // 'light' | 'dark' | null
  const { setColorScheme } = useColorScheme();
  const preference = useThemeStore((s) => s.preference);
  const themeLoading = useThemeStore((s) => s.isLoading);
  const loadPreference = useThemeStore((s) => s.loadPreference);
  const accent = useThemeStore((s) => s.accent); // Fase 12-2
  const applyServer = useThemeStore((s) => s.applyServer);
  // Fase 12-2: la apariencia guardada en el usuario llega en el paquete (también el de la
  // caché: sin conexión rige la última conocida).
  const serverAppearance = useSyncStore((s) => s.bundle?.appearance);

  // Server config (v1.2-D): la URL del API la elige el usuario (SecureStore).
  const serverLoading = useServerStore((s) => s.isLoading);
  const loadServerUrl = useServerStore((s) => s.loadServerUrl);

  const isLoading = authLoading || themeLoading || serverLoading;

  // L-1 (Fase 13-2): la base cifrada ahora falla CERRADO (secureDb.ts) — si no se pudo
  // abrir, no hay con qué seguir (cola offline, caché): se tapa toda la app en vez de
  // dejar que cada pantalla falle suelta al tocar la base.
  const [dbFatalError, setDbFatalError] = useState<string | null>(null);

  // Fix C1: pantalla actual (plantilla de ruta, sin parámetros) para los errores.
  const segments = useSegments();
  const screenKey = segments.join('/');
  useEffect(() => {
    setCurrentScreen(screenKey || null);
  }, [screenKey]);

  // Esquema resuelto (mismo cálculo que el effect que aplica NativeWind). La
  // barra de estado usa un estilo explícito según el tema: con 'auto' + el
  // `userInterfaceStyle: light` del app.json, los iconos siempre saldrían
  // oscuros (ilegibles sobre el header oscuro).
  const resolvedDark =
    preference === 'system' ? systemScheme === 'dark' : preference === 'dark';

  useEffect(() => {
    // Base local cifrada + esquema offline (Fase 6-2: migra la cola vieja).
    getAppDb().catch((e) => setDbFatalError(e instanceof Error ? e.message : String(e)));
    loadPreference();
    // Fase 4: la sesión se restaura DESPUÉS de leer la URL del servidor. Antes
    // corrían a la vez: el refresh salía sin servidor, fallaba y el catch borraba
    // el token (el APK pedía login en cada apertura).
    void loadServerUrl().then(() => initialize());
  }, [initialize, loadPreference, loadServerUrl]);

  useEffect(() => {
    if (!themeLoading) void applyServer(serverAppearance);
  }, [themeLoading, serverAppearance, applyServer]);

  useEffect(() => {
    if (!themeLoading) {
      if (preference === 'system') {
        // Nunca pasar 'system' a NativeWind (darkMode:'class' no lo resuelve);
        // resolvemos el esquema del sistema con React Native primero. RN puede
        // devolver null/undefined/'unspecified' → cae a 'light'.
        setColorScheme(systemScheme === 'dark' ? 'dark' : 'light');
      } else {
        setColorScheme(preference);
      }
    }
    // systemScheme en deps: si el usuario cambia el tema del sistema con la app
    // abierta y la preferencia es 'system', la app se actualiza en vivo.
  }, [preference, themeLoading, systemScheme, setColorScheme]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Fase 12-2: colores del tema (modo + acento) como variables CSS de NativeWind. */}
      <View style={[{ flex: 1 }, vars(themeVars(resolvedDark ? 'dark' : 'light', accent))]}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <StatusBar style={resolvedDark ? 'light' : 'dark'} />
            <DevBanner />
            {isLoading ? (
              <View className="flex-1 items-center justify-center bg-surface dark:bg-gray-900">
                <ActivityIndicator size="large" className="text-primary" />
              </View>
            ) : dbFatalError ? (
              <View className="flex-1 items-center justify-center gap-3 bg-surface px-6 dark:bg-gray-900">
                <Text className="text-center text-base font-medium text-gray-900 dark:text-gray-100">
                  No se pudo preparar la base de datos cifrada del teléfono.
                </Text>
                <Text className="text-center text-sm text-gray-500 dark:text-gray-400">{dbFatalError}</Text>
                <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
                  Cierra la app por completo y vuelve a abrirla para reintentar. Tus datos no se perdieron.
                </Text>
              </View>
            ) : (
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="(server-config)" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="(app)" />
              </Stack>
            )}
            {/* Fase 5: bloqueo con huella, tapa de privacidad y notificaciones locales. */}
            {!isLoading && !dbFatalError && <AppShield />}
          </SafeAreaProvider>
        </QueryClientProvider>
      </View>
    </GestureHandlerRootView>
  );
}
