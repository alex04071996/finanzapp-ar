import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Text, View, type AppStateStatus } from 'react-native';
import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useAuthStore } from '@/stores/auth.store';
import { useLockStore } from '@/stores/lock.store';
import { confirmDialog } from '@/lib/dialog';
import { alertRefOf, requestPermission, routeForTarget, shouldAskPermission, syncSchedule } from '@/lib/localNotifications';
import { notificationsApi } from '@/api/endpoints/notifications';
import { afterOperation } from '@/offline/refresh';

// ─────────────────────────────────────────────────────────────────────────
// Fase 5 — capa sobre toda la app (va en el root, encima del Stack):
//  - Pantalla de bloqueo (huella / PIN del teléfono) sin desmontar la app.
//  - Tapa de privacidad al pasar a segundo plano en Android < 13 (en 13+ lo hace
//    setRecentsScreenshotEnabled(false), plugins/withRecentsProtection.js).
//  - Notificaciones locales: pedir el permiso explicando para qué (una vez),
//    sincronizar el calendario al abrir/volver y abrir la pantalla al tocar.
// ─────────────────────────────────────────────────────────────────────────

const NEEDS_COVER = Platform.OS === 'android' && Number(Platform.Version) < 33;

export function AppShield() {
  const router = useRouter();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authLoading = useAuthStore((s) => s.isLoading);
  const { loaded, locked, authenticating, load, unlock, onBackground, onForeground } = useLockStore();
  // RN 0.88 tipa `currentState` como posible null/undefined al arrancar: se conserva como
  // "desconocido" (null), igual que antes (sin huella ni sin cubierta hasta el primer evento).
  const [appState, setAppState] = useState<AppStateStatus | null>((AppState.currentState as AppStateStatus | null | undefined) ?? null);
  const prompted = useRef(false);

  useEffect(() => {
    void load();
    const sub = AppState.addEventListener('change', (next) => {
      setAppState(next);
      if (next === 'background') onBackground();
      if (next === 'active') {
        onForeground();
        void syncSchedule();
      }
    });
    return () => sub.remove();
  }, [load, onBackground, onForeground]);

  const showLock = loaded && locked && isAuthenticated && !authLoading;

  // Al mostrarse el bloqueo, pedir la huella directamente (una vez por bloqueo).
  useEffect(() => {
    if (!showLock) {
      prompted.current = false;
      return;
    }
    if (!prompted.current && appState === 'active') {
      prompted.current = true;
      void unlock();
    }
  }, [showLock, appState, unlock]);

  // Con sesión y desbloqueada: permiso (explicado, una vez) y calendario.
  useEffect(() => {
    if (!isAuthenticated || authLoading || showLock) return;
    let cancelled = false;
    void (async () => {
      if (await shouldAskPermission()) {
        const ok = await confirmDialog(
          'Avisos de FinanzApp',
          'Te avisaremos de tus pagos de tarjeta (unos días antes y el día límite), del día de corte para revisar compras y del corte mensual de tus cuentas. Puedes cambiar la hora o desactivarlos en Ajustes.',
          { confirmText: 'Activar avisos', cancelText: 'Ahora no', destructive: false },
        );
        if (ok && !cancelled) await requestPermission();
      }
      if (!cancelled) await syncSchedule({ force: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, authLoading, showLock]);

  // Tocar una notificación abre su pantalla (también si la app arrancó por ella).
  // Fase 12-1: y marca leída su alerta del panel (si la trae). Sin cola: sin conexión
  // queda sin leer (se lee en la pestaña Alertas). Leer no resuelve el pendiente.
  useEffect(() => {
    if (!isAuthenticated || authLoading) return;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const data = response.notification.request.content.data;
      const route = routeForTarget(data?.target);
      if (route) router.push(route as never);
      const ref = alertRefOf(data);
      if (ref) void notificationsApi.readByReference(ref).then(() => afterOperation(), () => {});
    };
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      open(r);
      if (r) void Notifications.clearLastNotificationResponseAsync();
    });
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [isAuthenticated, authLoading, router]);

  if (showLock) {
    return (
      <View
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        className="items-center justify-center bg-surface px-8 dark:bg-gray-900"
        accessibilityViewIsModal
      >
        <Text className="text-3xl font-bold text-gray-900 dark:text-gray-100">FinanzApp</Text>
        <Text className="mt-2 text-center text-base text-gray-600 dark:text-gray-300">
          La app está bloqueada. Usa tu huella o el bloqueo del teléfono.
        </Text>
        <Pressable
          onPress={() => void unlock()}
          disabled={authenticating}
          accessibilityRole="button"
          className="mt-8 min-h-12 items-center justify-center rounded-xl bg-primary px-8"
        >
          <Text className="text-base font-semibold text-on-primary">{authenticating ? 'Verificando…' : 'Desbloquear'}</Text>
        </Pressable>
      </View>
    );
  }
  if (NEEDS_COVER && appState !== 'active' && isAuthenticated) {
    return <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} className="bg-surface dark:bg-gray-900" />;
  }
  return null;
}
