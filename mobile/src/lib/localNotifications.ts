import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import type { NotificationScheduleResponse, ScheduledEventTarget } from '@finanzapp/contracts';
import { apiClient } from '@/api/client';
import { NOTIF_ASKED_KEY, NOTIF_HOUR_KEY } from '@/constants/config';

// ─────────────────────────────────────────────────────────────────────────
// Fase 5 — notificaciones LOCALES (sustituyen a ntfy). El servidor da el
// calendario (GET /notifications/schedule, ids estables); la app cancela lo que
// programó y reprograma esos eventos a la hora elegida (idempotente). Canal de
// Android propio. Sin permiso de alarma exacta (decisión del usuario): Android
// puede entregar los avisos con algunos minutos de retraso.
// ─────────────────────────────────────────────────────────────────────────

export const CHANNEL_ID = 'recordatorios';
export const DEFAULT_HOUR = 9;
export const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6:00 – 22:00
const SYNC_EVERY_MS = 60 * 60 * 1000;

// Se muestran también con la app abierta (expo-notifications 56: banner + lista).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function ensureChannel(): Promise<void> {
  // En Android 13+ el diálogo de permiso no aparece si no existe un canal.
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Recordatorios',
    description: 'Avisos de pago, fecha límite, día de corte y corte mensual',
    importance: Notifications.AndroidImportance.HIGH,
  });
}

export async function permissionGranted(): Promise<boolean> {
  return (await Notifications.getPermissionsAsync()).granted;
}

export async function requestPermission(): Promise<boolean> {
  await ensureChannel();
  await SecureStore.setItemAsync(NOTIF_ASKED_KEY, '1');
  return (await Notifications.requestPermissionsAsync()).granted;
}

// ¿Hay que explicar y pedir el permiso? (una sola vez; después, desde Ajustes).
export async function shouldAskPermission(): Promise<boolean> {
  if ((await SecureStore.getItemAsync(NOTIF_ASKED_KEY)) === '1') return false;
  const p = await Notifications.getPermissionsAsync();
  return !p.granted && p.canAskAgain;
}

export async function getHour(): Promise<number> {
  const v = Number(await SecureStore.getItemAsync(NOTIF_HOUR_KEY));
  return HOURS.includes(v) ? v : DEFAULT_HOUR;
}

export async function setHour(hour: number): Promise<void> {
  await SecureStore.setItemAsync(NOTIF_HOUR_KEY, String(hour));
  await syncSchedule({ force: true });
}

let lastSync = 0;
let inFlight: Promise<number | null> | null = null;

// Reprograma los avisos. Devuelve cuántos quedaron programados (null si no se
// pudo: sin permiso o sin red; los ya programados siguen vigentes).
export function syncSchedule(opts: { force?: boolean } = {}): Promise<number | null> {
  if (!opts.force && Date.now() - lastSync < SYNC_EVERY_MS) return Promise.resolve(null);
  inFlight ??= (async () => {
    try {
      if (!(await permissionGranted())) return null;
      await ensureChannel();
      const { data } = await apiClient.get<NotificationScheduleResponse>('/api/notifications/schedule', {
        params: { days: 60 },
        headers: { 'X-Background': '1' },
      });
      const hour = await getHour();
      await Notifications.cancelAllScheduledNotificationsAsync();
      const now = Date.now();
      let count = 0;
      for (const e of data.events) {
        const [y, m, d] = e.date.split('-').map(Number) as [number, number, number];
        const when = new Date(y, m - 1, d, hour, 0, 0, 0); // hora local del teléfono
        if (when.getTime() <= now + 60_000) continue; // hora ya pasada
        await Notifications.scheduleNotificationAsync({
          identifier: e.id,
          content: { title: e.title, body: e.body, data: { target: e.target, eventId: e.id, alert: e.alert ?? null } }, // Fase 12-1: + alerta
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL_ID },
        });
        count++;
      }
      lastSync = Date.now();
      return count;
    } catch (e) {
      console.warn('[localNotifications] no se pudo sincronizar:', (e as Error).message);
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export async function scheduledCount(): Promise<number> {
  return (await Notifications.getAllScheduledNotificationsAsync()).length;
}

// "Enviar notificación de prueba": llega en unos segundos por el mismo canal.
export async function sendTest(): Promise<void> {
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'FinanzApp: notificación de prueba',
      body: 'Así te llegarán los avisos de pago y de corte.',
      data: { target: { screen: 'credit_card' } satisfies ScheduledEventTarget },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: CHANNEL_ID },
  });
}

// Pantalla de destino al tocar una notificación (módulo puro, probado).
export { alertRefOf, routeForTarget } from './notificationTargets';
