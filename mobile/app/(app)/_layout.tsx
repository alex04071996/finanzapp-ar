import { useEffect } from 'react';
import { Redirect, Tabs } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { useHeaderStyles } from '@/hooks/useHeaderStyles';
import { useServerStore } from '@/stores/server.store';
import { notificationsApi } from '@/api/endpoints/notifications';
import { configApi } from '@/api/endpoints/config';
import { QUERY_KEYS, CURRENCY_LOCALE_MAP } from '@/constants/config';
import { setFormatConfig } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { useOfflineRuntime } from '@/offline/useOfflineRuntime';
import { useThemeColors } from '@/theme/useThemeColors';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Secciones que se abren desde el Inicio o los avisos (Ajustes, Metas, Inversiones, Préstamos,
// Presupuesto, Por confirmar): son pestañas SIN botón en la barra, con su propia pila.
// Fix EXPO-1: NO usar `href: null`. Desde expo-router 58 equivale a `hidden: true`, y una
// pestaña oculta que recibe el foco REDIRIGE a la inicial (pantalla en blanco → Inicio).
// Aquí solo se esconde el botón; la ruta sigue siendo navegable.
const SECTION_WITHOUT_BUTTON = {
  tabBarButton: () => null,
  tabBarItemStyle: { display: 'none' as const },
  headerShown: false,
  popToTopOnBlur: true,
};

function TabIcon({ emoji }: { emoji: string }) {
  return <Text style={{ fontSize: 22 }}>{emoji}</Text>;
}

export default function AppLayout() {
  const { isAuthenticated } = useAuth();
  const serverConfigured = useServerStore((s) => s.isConfigured);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const headerStyles = useHeaderStyles();
  const themeColors = useThemeColors();
  // Fase 6-2: caché, motor de sincronización y sus disparos (solo con sesión).
  useOfflineRuntime(isAuthenticated && serverConfigured);
  const { offline, bundle } = useOfflineData();

  const { data } = useQuery({
    queryKey: QUERY_KEYS.NOTIFICATIONS,
    queryFn: notificationsApi.getUnread,
    refetchInterval: 60000,
    enabled: isAuthenticated && !offline,
  });

  // Config de instancia (v1.2-C): decide el gate de primer uso y aplica la
  // moneda/locale al formato de dinero. Vive aquí (no en el root) porque este
  // es el límite de usuarios autenticados y está dentro del QueryClientProvider.
  const configQ = useQuery({
    queryKey: QUERY_KEYS.INSTANCE_CONFIG,
    queryFn: configApi.getConfig,
    enabled: isAuthenticated,
  });

  // Sin servidor, la config (moneda) sale del paquete guardado.
  const config = configQ.data ?? bundle?.config;
  useEffect(() => {
    if (config) {
      setFormatConfig(
        config.currency,
        CURRENCY_LOCALE_MAP[config.currency] ?? config.locale,
      );
    }
  }, [config]);

  // Server config (v1.2-D) va PRIMERO: sin servidor, a configurarlo.
  if (!serverConfigured) {
    return <Redirect href="/(server-config)" />;
  }

  if (!isAuthenticated) return <Redirect href="/(auth)/login" />;

  // Esperar la config antes de decidir (evita un flash del dashboard).
  if (configQ.isLoading && !bundle) {
    return (
      <View className="flex-1 items-center justify-center bg-surface dark:bg-gray-900">
        <ActivityIndicator size="large" className="text-primary" />
      </View>
    );
  }

  // Primer uso: forzar el cambio de la contraseña inicial.
  if (config?.password_is_default) {
    return <Redirect href="/(auth)/change-password-required" />;
  }

  const count = (offline ? bundle?.alerts?.count : data?.count) ?? 0;

  return (
    <Tabs
      backBehavior="initialRoute"
      screenOptions={{
        ...headerStyles,
        tabBarStyle: {
          backgroundColor: isDark ? '#1f2937' : '#ffffff',
          borderTopColor: isDark ? '#374151' : '#e5e7eb',
        },
        tabBarActiveTintColor: themeColors.accent, // Fase 12-2: acento como texto (≥ 4.5 sobre la barra)
        tabBarInactiveTintColor: isDark ? '#9ca3af' : '#6b7280',
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Inicio',
          headerShown: false,
          tabBarIcon: () => <TabIcon emoji="🏠" />,
        }}
      />
      <Tabs.Screen
        name="credit"
        options={{
          title: 'Crédito',
          headerShown: false,
          href: '/credit',
          // Al salir del tab, su pila se reinicia a la lista (index). Evita que
          // al volver aparezca una tarjeta/pantalla profunda vieja.
          popToTopOnBlur: true,
          tabBarIcon: () => <TabIcon emoji="💳" />,
        }}
      />
      <Tabs.Screen
        name="debit"
        options={{
          title: 'Débito',
          headerShown: false,
          popToTopOnBlur: true,
          tabBarIcon: () => <TabIcon emoji="💰" />,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Alertas',
          headerShown: false,
          popToTopOnBlur: true,
          tabBarIcon: () => <TabIcon emoji="🔔" />,
          tabBarBadge: count > 0 ? count : undefined,
        }}
      />
      {/* Ajustes es un Stack anidado (settings/_layout) con sus propios headers;
          se oculta de la barra de tabs y su header lo provee el Stack. */}
      <Tabs.Screen
        name="settings"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 8b-1: metas (solo lectura; desde el Inicio). */}
      <Tabs.Screen
        name="plans"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 10a-1: inversiones a plazo (solo lectura; desde el Inicio y los avisos). */}
      <Tabs.Screen
        name="investments"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 9-1: préstamos (solo lectura; desde el Inicio). */}
      <Tabs.Screen
        name="loans"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 8a-2: presupuesto del mes (solo lectura; desde el Inicio y las alertas). */}
      <Tabs.Screen
        name="budget"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 11-1: ingresos extra (lista y detalle de solo lectura; cobro y venta rápida, también sin conexión). */}
      <Tabs.Screen
        name="income"
        options={SECTION_WITHOUT_BUTTON}
      />
      {/* Fase 8a-1: "Por confirmar" (Stack propio; se entra desde el Inicio y los avisos). */}
      <Tabs.Screen
        name="recurring"
        options={SECTION_WITHOUT_BUTTON}
      />
    </Tabs>
  );
}
