import { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS, CURRENCY_LOCALE_MAP } from '@/constants/config';
import { authApi } from '@/api/endpoints/auth';
import { configApi } from '@/api/endpoints/config';
import { useAuth } from '@/hooks/useAuth';
import { useServerStore } from '@/stores/server.store';
import { AppearanceSettings } from '@/components/settings/AppearanceSettings';
import { formatDate, setFormatConfig } from '@/lib/format';
import { confirmDialog, notifyDialog } from '@/lib/dialog';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LockSettings } from '@/components/settings/LockSettings';
import { NotificationSettings } from '@/components/settings/NotificationSettings';
import { SyncDetails } from '@/components/offline/SyncIndicator';
import { AppVersionCard } from '@/components/settings/AppVersionCard';
import { ServerCard } from '@/components/settings/ServerCard';
import { handleLogoutBlocked } from '@/components/offline/logoutBlocked';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function SettingsRow({
  label,
  onPress,
  badge,
}: {
  label: string;
  onPress: () => void;
  badge?: { text: string; warning?: boolean };
}) {
  return (
    <TouchableOpacity
      className="flex-row items-center justify-between border-b border-gray-100 bg-white px-4 py-4 dark:border-gray-700 dark:bg-gray-800"
      onPress={onPress}
    >
      <Text className="text-base text-gray-900 dark:text-gray-100">
        {label}
      </Text>
      <View className="flex-row items-center">
        {badge ? (
          <Text
            className={`mr-2 text-sm ${badge.warning ? 'text-warning' : 'text-gray-400 dark:text-gray-500'}`}
          >
            {badge.text}
          </Text>
        ) : null}
        <Text className="text-gray-400 dark:text-gray-500">›</Text>
      </View>
    </TouchableOpacity>
  );
}

// Zonas horarias ofrecidas, agrupadas por región (IANA).
const TIMEZONE_GROUPS: { region: string; zones: string[] }[] = [
  {
    region: 'América',
    zones: [
      'America/Monterrey',
      'America/Mexico_City',
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
      'America/Bogota',
      'America/Lima',
      'America/Santiago',
      'America/Argentina/Buenos_Aires',
      'America/Sao_Paulo',
    ],
  },
  {
    region: 'Europa',
    zones: [
      'Europe/Madrid',
      'Europe/London',
      'Europe/Paris',
      'Europe/Berlin',
      'Europe/Rome',
      'Europe/Moscow',
    ],
  },
  {
    region: 'Asia',
    zones: [
      'Asia/Tokyo',
      'Asia/Shanghai',
      'Asia/Kolkata',
      'Asia/Dubai',
      'Asia/Bangkok',
    ],
  },
  {
    region: 'Otros',
    zones: ['UTC', 'Pacific/Auckland', 'Australia/Sydney'],
  },
];

const CURRENCY_OPTIONS = [
  'MXN', 'USD', 'EUR', 'GBP', 'BRL', 'ARS', 'COP', 'CLP', 'PEN', 'UYU',
];

export default function SettingsScreen() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const clearServerUrl = useServerStore((s) => s.clearServerUrl);

  const statusQ = useQuery({
    queryKey: QUERY_KEYS.SECURITY_QUESTIONS_STATUS,
    queryFn: authApi.getSecurityQuestionsStatus,
  });
  const configured = statusQ.data?.configured ?? true; // no mostrar badge mientras carga

  // ── Config de instancia (v1.2-C) ──
  const configQ = useQuery({
    queryKey: QUERY_KEYS.INSTANCE_CONFIG,
    queryFn: configApi.getConfig,
  });
  // Selección local (null = sin cambios respecto a la config cargada).
  const [tz, setTz] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const selectedTz = tz ?? configQ.data?.timezone ?? '';
  const selectedCurrency = currency ?? configQ.data?.currency ?? '';
  const instanceChanged =
    !!configQ.data &&
    (selectedTz !== configQ.data.timezone ||
      selectedCurrency !== configQ.data.currency);

  const saveInstance = useMutation({
    mutationFn: () =>
      configApi.updateConfig({
        timezone: selectedTz,
        currency: selectedCurrency,
        locale: CURRENCY_LOCALE_MAP[selectedCurrency] ?? selectedCurrency,
      }),
    onSuccess: async () => {
      setFormatConfig(
        selectedCurrency,
        CURRENCY_LOCALE_MAP[selectedCurrency] ?? selectedCurrency,
      );
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.INSTANCE_CONFIG });
      setTz(null);
      setCurrency(null);
      await notifyDialog(
        'Configuración guardada',
        'La zona horaria y la moneda se actualizaron.',
      );
    },
  });

  async function onLogout() {
    const ok = await confirmDialog(
      '¿Cerrar sesión?',
      'Tendrás que volver a iniciar sesión.',
      { confirmText: 'Salir' },
    );
    if (!ok) return;
    try {
      await logout();
    } catch (e) {
      if (!handleLogoutBlocked(e, router)) throw e;
    }
  }

  // Solo nativo: reconfigurar el servidor (cierra sesión y borra la URL guardada).
  async function onChangeServer() {
    const ok = await confirmDialog(
      '¿Cambiar servidor?',
      'Se cerrará tu sesión y deberás configurar la conexión nuevamente.',
      { confirmText: 'Cambiar' },
    );
    if (ok) {
      // Fase 6-3: con pendientes se bloquea (se enviarían a otro servidor).
      try {
        await logout();
      } catch (e) {
        if (handleLogoutBlocked(e, router)) return;
        throw e;
      }
      await clearServerUrl();
      router.replace('/(server-config)');
    }
  }

  const primaryName = user?.full_name || user?.username || '—';
  const initial = primaryName.charAt(0).toUpperCase();

  return (
    <ScrollView className="flex-1 bg-surface dark:bg-gray-900" contentContainerClassName="p-4">
      <SectionHeader title="Mi cuenta" />
      <AppCard>
        <View className="flex-row items-center">
          <View className="mr-4 h-14 w-14 items-center justify-center rounded-full bg-primary">
            <Text className="text-2xl font-bold text-on-primary">{initial}</Text>
          </View>
          <View>
            <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">
              {primaryName}
            </Text>
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              @{user?.username ?? '—'}
            </Text>
            {user?.created_at ? (
              <Text className="text-xs text-gray-400 dark:text-gray-500">
                Miembro desde {formatDate(user.created_at.slice(0, 10))}
              </Text>
            ) : null}
          </View>
        </View>
      </AppCard>
      <View className="mt-3 overflow-hidden rounded-2xl border border-gray-100 dark:border-gray-700">
        <SettingsRow
          label="Editar perfil"
          onPress={() => router.push('/settings/profile')}
        />
        <SettingsRow
          label="Cambiar contraseña"
          onPress={() => router.push('/settings/change-password')}
        />
      </View>

      <SectionHeader title="Seguridad" />
      <LockSettings />
      <View className="mt-3 overflow-hidden rounded-2xl border border-gray-100 dark:border-gray-700">
        <SettingsRow
          label="Preguntas de seguridad"
          onPress={() => router.push('/settings/security-questions')}
          badge={
            !configured ? { text: 'No configuradas', warning: true } : undefined
          }
        />
      </View>

      <SectionHeader title="Instancia" />
      <AppCard>
        <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
          Zona horaria
        </Text>
        {TIMEZONE_GROUPS.map((group) => (
          <View key={group.region} className="mb-2">
            <Text className="mb-1 text-xs font-semibold uppercase text-gray-400 dark:text-gray-500">
              {group.region}
            </Text>
            <View className="gap-1">
              {group.zones.map((zone) => {
                const active = selectedTz === zone;
                return (
                  <TouchableOpacity
                    key={zone}
                    onPress={() => setTz(zone)}
                    className={`rounded-lg px-3 py-2 ${active ? 'bg-primary' : 'bg-gray-100 dark:bg-gray-700'}`}
                  >
                    <Text
                      className={`text-sm ${active ? 'font-semibold text-on-primary' : 'text-gray-700 dark:text-gray-300'}`}
                    >
                      {zone}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ))}

        <Text className="mb-2 mt-2 text-sm font-medium text-gray-700 dark:text-gray-300">
          Moneda
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {CURRENCY_OPTIONS.map((c) => {
            const active = selectedCurrency === c;
            return (
              <TouchableOpacity
                key={c}
                onPress={() => setCurrency(c)}
                className={`rounded-lg px-4 py-2 ${active ? 'bg-primary' : 'bg-gray-100 dark:bg-gray-700'}`}
              >
                <Text
                  className={`text-sm ${active ? 'font-semibold text-on-primary' : 'text-gray-700 dark:text-gray-300'}`}
                >
                  {c}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {instanceChanged ? (
          <TouchableOpacity
            className={`mt-4 rounded-lg bg-primary py-3 ${saveInstance.isPending ? 'opacity-50' : ''}`}
            onPress={() => saveInstance.mutate()}
            disabled={saveInstance.isPending}
          >
            <Text className="text-center font-semibold text-on-primary">
              {saveInstance.isPending ? 'Guardando…' : 'Guardar'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </AppCard>

      <SectionHeader title="Administración" />
      <View className="overflow-hidden rounded-2xl border border-gray-100 dark:border-gray-700">
        <SettingsRow
          label="Códigos de invitación"
          onPress={() => router.push('/settings/invitation-codes')}
        />
      </View>

      {/* Fase 6-2: estado del offline y botón "Sincronizar". */}
      <SectionHeader title="Sincronización" />
      <AppCard>
        <SyncDetails />
      </AppCard>

      <SectionHeader title="Notificaciones" />
      <NotificationSettings />

      <SectionHeader title="Exportar datos" />
      <AppCard>
        <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
          Exportar resumen financiero
        </Text>
        <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Comparte un resumen de tu situación financiera actual.
        </Text>
        <View className="mt-3 rounded-lg bg-primary py-3 opacity-40">
          <Text className="text-center font-semibold text-on-primary">
            Exportar resumen — Próximamente
          </Text>
        </View>
        <Text className="mt-2 text-center text-xs text-gray-400 dark:text-gray-500">
          Disponible en una próxima versión
        </Text>
      </AppCard>

      <AppearanceSettings />

      <SectionHeader title="Aplicación" />
      <AppVersionCard />
      <View className="mt-3">
        <ServerCard />
      </View>
      <View className="mt-3 overflow-hidden rounded-2xl border border-gray-100 dark:border-gray-700">
        <SettingsRow label="Cambiar servidor" onPress={onChangeServer} />
      </View>

      <TouchableOpacity
        className="mb-8 mt-6 rounded-lg border border-danger py-3"
        onPress={onLogout}
      >
        <Text className="text-center font-semibold text-danger">
          Cerrar sesión
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
