import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import type { ThemeAccent } from '@finanzapp/contracts';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { preferencesApi } from '@/api/endpoints/preferences';
import type { AxiosError } from 'axios';
import { afterOperation } from '@/offline/refresh';
import { useSyncStore } from '@/offline/runtime';
import { useThemeStore, type ThemePreference } from '@/stores/theme.store';
import { ACCENT_IDS, ACCENTS } from '@/theme/palette';
import { useColorScheme } from 'nativewind';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — Ajustes → Apariencia: modo y acento, guardados en el usuario (los ve también
// la web). Requiere conexión y se aplica al guardar; sin conexión rige la última
// preferencia conocida y los controles quedan deshabilitados (con guarda).
// ─────────────────────────────────────────────────────────────────────────

export const MODE_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: '☀️ Claro' },
  { value: 'dark', label: '🌙 Oscuro' },
  { value: 'system', label: '⚙️ Sistema' },
];

export function AppearanceSettings() {
  const preference = useThemeStore((s) => s.preference);
  const accent = useThemeStore((s) => s.accent);
  const setLocal = useThemeStore((s) => s.setLocal);
  const online = useSyncStore((s) => s.connection === 'online');
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const [pending, setPending] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (patch: { mode?: ThemePreference; accent?: ThemeAccent }) =>
      preferencesApi.updateAppearance({ mode: preference, accent, ...patch }),
    onSuccess: async (saved) => {
      await setLocal({ preference: saved.mode, accent: saved.accent });
      await afterOperation(); // renueva el paquete (trae la preferencia guardada)
    },
    onSettled: () => setPending(null),
  });
  const blocked = !online || save.isPending;
  const choose = (key: string, patch: { mode?: ThemePreference; accent?: ThemeAccent }) => {
    if (blocked) return; // guarda: sin conexión o guardando
    setPending(key);
    save.mutate(patch);
  };

  return (
    <>
      <SectionHeader title="Apariencia" />
      <AppCard>
        <Text className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">Modo</Text>
        <Text className="mb-3 text-xs text-gray-500 dark:text-gray-400">
          {online ? 'Se guarda en tu usuario: lo ves igual en la web.' : 'Requiere conexión. Sin conexión se usa la última preferencia guardada.'}
        </Text>
        <View className="flex-row gap-2" accessibilityRole="radiogroup">
          {MODE_OPTIONS.map((o) => {
            const active = preference === o.value;
            return (
              <TouchableOpacity
                key={o.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: active, disabled: blocked }}
                onPress={() => !active && choose(`mode:${o.value}`, { mode: o.value })}
                className={`min-h-11 flex-1 items-center justify-center rounded-lg py-2 ${active ? 'bg-primary' : 'bg-gray-100 dark:bg-gray-700'} ${!online ? 'opacity-60' : ''}`}
              >
                {pending === `mode:${o.value}` ? (
                  <ActivityIndicator className="text-gray-600 dark:text-gray-300" />
                ) : (
                  <Text className={`text-sm font-medium ${active ? 'text-on-primary' : 'text-gray-700 dark:text-gray-200'}`}>{o.label}</Text>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        <Text className="mb-3 mt-5 text-sm font-medium text-gray-700 dark:text-gray-300">Acento</Text>
        <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
          {ACCENT_IDS.map((id) => {
            const active = accent === id;
            const c = ACCENTS[id][scheme];
            return (
              <TouchableOpacity
                key={id}
                accessibilityRole="radio"
                accessibilityLabel={ACCENTS[id].label}
                accessibilityState={{ checked: active, disabled: blocked }}
                onPress={() => !active && choose(`accent:${id}`, { accent: id })}
                style={{ width: '31%', borderColor: active ? c.fill : undefined, borderWidth: active ? 2 : 1 }}
                className={`min-h-11 flex-row items-center gap-2 rounded-lg px-2 py-2 ${active ? '' : 'border-gray-200 dark:border-gray-700'} ${!online ? 'opacity-60' : ''}`}
              >
                <View style={{ backgroundColor: c.fill }} className="h-6 w-6 items-center justify-center rounded-full">
                  {pending === `accent:${id}` ? (
                    <ActivityIndicator size="small" color={c.on} />
                  ) : active ? (
                    <Text style={{ color: c.on, fontSize: 12, fontWeight: '700' }}>✓</Text>
                  ) : null}
                </View>
                <Text numberOfLines={1} className={`flex-1 text-xs ${active ? 'font-semibold' : ''} text-gray-800 dark:text-gray-100`}>
                  {ACCENTS[id].label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {save.isError ? (
          <Text accessibilityRole="alert" className="mt-3 text-sm text-danger">
            No se guardó: {(save.error as AxiosError<{ message?: string }>).response?.data?.message ?? 'sin respuesta del servidor'}
          </Text>
        ) : null}
        <Text className="mt-3 text-xs text-accent underline">
          Así se ven los enlaces con el acento actual.
        </Text>
      </AppCard>
    </>
  );
}
