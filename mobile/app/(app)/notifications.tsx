import {
  ActivityIndicator,
  SectionList,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from '@/api/endpoints/notifications';
import { QUERY_KEYS } from '@/constants/config';
import { formatNotificationDate } from '@/lib/format';
import {
  NOTIFICATION_TYPE_LABELS,
  getNotificationRoute,
  webOnlyNotice,
} from '@/lib/notifications';
import { notifyDialog } from '@/lib/dialog';
import type { Notification } from '@finanzapp/contracts';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { useOfflineData } from '@/offline/runtime';
import { alertsFromBundle } from '@/offline/selectors';
import { labelOf } from '@/lib/labelOf';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 6-3: sin conexión, las alertas no leídas salen del paquete guardado en
// modo SOLO LECTURA (marcarlas como leídas requiere conexión).
// Fase 12-1: sección "Historial" con las leídas (las 30 más recientes, de la más
// reciente a la más antigua; también del paquete). Leer no resuelve el pendiente.
export default function NotificationsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // Alertas no tiene header nativo (headerShown:false)
  const qc = useQueryClient();

  const { offline, bundle, updatedAt } = useOfflineData();
  const q = useQuery({
    queryKey: QUERY_KEYS.NOTIFICATIONS,
    queryFn: notificationsApi.getUnread,
    enabled: !offline,
  });
  const { refetch, isRefetching } = q;
  const cached = offline && bundle ? alertsFromBundle(bundle) : null;
  const data = offline ? cached : q.data;
  const isLoading = !offline && q.isLoading;

  const invalidate = () =>
    void afterOperation(); // Fase 8b-1: refresco centralizado

  const markRead = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: invalidate,
  });
  const markAll = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: invalidate,
  });

  async function handlePress(n: Notification) {
    const route = getNotificationRoute(n.type, n.reference_id, n.reference_type);
    if (!offline && n.read_at === null) await markRead.mutateAsync(n.id);
    // Fase 12-3: las recurrentes sugeridas se revisan en la web (aquí solo el aviso).
    const notice = webOnlyNotice(n.type);
    if (notice) await notifyDialog(notice.title, notice.message);
    if (route) router.push(route as Href);
  }

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-surface dark:bg-gray-900">
        <ActivityIndicator size="large" className="text-primary" />
      </View>
    );
  }

  const items = data?.notifications ?? [];
  const history = data?.history ?? [];
  const count = data?.count ?? 0;
  const sections = [
    { key: 'unread', data: items },
    ...(history.length > 0 ? [{ key: 'history', data: history }] : []),
  ];

  const renderItem = ({ item }: { item: Notification }) => {
    const route = getNotificationRoute(
      item.type,
      item.reference_id,
      item.reference_type,
    );
    return (
      <TouchableOpacity
        className="flex-row items-start border-b border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800"
        style={route ? { cursor: 'pointer' } : undefined}
        onPress={() => handlePress(item)}
      >
        {item.read_at === null ? (
          <View className="mr-3 mt-2 h-2 w-2 rounded-full bg-primary" />
        ) : (
          <View className="mr-3 mt-2 h-2 w-2" />
        )}
        <View className="flex-1">
          <Text className="text-[10px] font-semibold uppercase text-gray-400 dark:text-gray-500">
            {labelOf(NOTIFICATION_TYPE_LABELS, item.type)}
          </Text>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {item.title}
          </Text>
          <Text className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            {item.message}
          </Text>
          <Text className="mt-1 text-xs text-gray-400 dark:text-gray-500">
            {formatNotificationDate(item.scheduled_for)}
          </Text>
        </View>
        {route ? (
          <Text className="ml-2 text-xl text-gray-300 dark:text-gray-600">→</Text>
        ) : null}
      </TouchableOpacity>
    );
  };

  return (
    <View
      className="flex-1 bg-surface dark:bg-gray-900"
      style={{ paddingTop: insets.top }}
    >
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-lg font-bold text-gray-900 dark:text-gray-100">
          {count > 0 ? `Alertas (${count})` : 'Alertas'}
        </Text>
        <SyncIndicator />
        {count > 0 && !offline ? (
          <TouchableOpacity
            onPress={() => markAll.mutate()}
            disabled={markAll.isPending}
          >
            <Text className="font-medium text-accent">
              Marcar todas como leídas
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      {offline && !cached ? (
        <Text className="px-4 text-sm text-gray-500 dark:text-gray-400">Sin conexión: no hay alertas guardadas en este teléfono.</Text>
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(n) => n.id}
        renderItem={renderItem}
        stickySectionHeadersEnabled={false}
        refreshing={!offline && isRefetching}
        onRefresh={offline ? undefined : refetch}
        renderSectionHeader={({ section }) =>
          section.key === 'history' ? (
            <View className="px-4 pb-2 pt-6">
              <Text accessibilityRole="header" className="text-base font-bold text-gray-900 dark:text-gray-100">
                Historial
              </Text>
              <Text className="text-xs text-gray-500 dark:text-gray-400">
                Leídas, de la más reciente a la más antigua (se guardan las últimas 30).
              </Text>
            </View>
          ) : null
        }
        renderSectionFooter={({ section }) =>
          section.key === 'unread' && section.data.length === 0 ? (
            <View className="items-center justify-center py-16">
              <Text className="text-3xl">🔔</Text>
              <Text className="mt-2 text-gray-500 dark:text-gray-400">
                No tienes notificaciones pendientes
              </Text>
            </View>
          ) : null
        }
      />
    </View>
  );
}

