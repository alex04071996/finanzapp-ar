import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatAgo } from '@/offline/ago';
import { syncNow, useSyncStore } from '@/offline/runtime';
import { useNow } from '@/offline/useNow';
import { metaOf } from '@/lib/labelOf';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — indicador discreto del encabezado: en línea / sin conexión /
// sincronizando / N pendientes / N por revisar. Al tocarlo: detalle y botón
// "Sincronizar" (ignora la espera entre reintentos).
// ─────────────────────────────────────────────────────────────────────────

type Tone = 'ok' | 'muted' | 'warn' | 'danger';

const DOT: Record<Tone, string> = {
  ok: 'bg-success',
  muted: 'bg-gray-400',
  warn: 'bg-warning',
  danger: 'bg-danger',
};

function useIndicator(): { label: string; tone: Tone; busy: boolean } {
  const s = useSyncStore();
  if (s.syncing) return { label: 'Sincronizando…', tone: 'muted', busy: true };
  if (s.review > 0) return { label: `${s.review} por revisar`, tone: 'danger', busy: false };
  if (s.connection === 'offline') {
    return { label: s.pending > 0 ? `Sin conexión · ${s.pending}` : 'Sin conexión', tone: 'warn', busy: false };
  }
  if (s.pending > 0) return { label: `${s.pending} pendiente${s.pending === 1 ? '' : 's'}`, tone: 'warn', busy: false };
  if (s.connection === 'online') return { label: 'En línea', tone: 'ok', busy: false };
  return { label: 'Comprobando…', tone: 'muted', busy: true };
}

export function SyncIndicator() {
  const [open, setOpen] = useState(false);
  const { label, tone, busy } = useIndicator();
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Estado de sincronización: ${label}. Toca para ver el detalle`}
        hitSlop={8}
        className="min-h-11 flex-row items-center justify-center px-2"
      >
        <View className="flex-row items-center rounded-full border border-gray-200 bg-white px-2.5 py-1 dark:border-gray-600 dark:bg-gray-800">
          {busy ? <ActivityIndicator size="small" className="text-gray-500 dark:text-gray-400" /> : <View className={`h-2 w-2 rounded-full ${metaOf(DOT, tone, 'bg-gray-400')}`} />}
          <Text className="ml-1.5 text-xs font-medium text-gray-700 dark:text-gray-200" numberOfLines={1}>
            {label}
          </Text>
        </View>
      </Pressable>
      <SyncSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between py-1.5">
      <Text className="text-sm text-gray-500 dark:text-gray-400">{label}</Text>
      <Text className="text-sm font-medium text-gray-900 dark:text-gray-100">{value}</Text>
    </View>
  );
}

export function SyncDetails({ onNavigate }: { onNavigate?: () => void } = {}) {
  const s = useSyncStore();
  const router = useRouter();
  const now = useNow(30_000);
  const updatedAt = s.bundleFetchedAt === null ? null : Math.max(s.bundleFetchedAt, s.bundleVerifiedAt ?? 0);
  const conn = s.connection === 'online' ? 'En línea' : s.connection === 'offline' ? 'Sin conexión' : 'Comprobando…';
  return (
    <View>
      <Row label="Servidor" value={conn} />
      <Row label="Pendientes de enviar" value={String(s.pending)} />
      <Row label="Por revisar" value={String(s.review)} />
      <Row label="Datos guardados" value={updatedAt ? `Actualizados ${formatAgo(updatedAt, now)}` : 'Aún no hay'} />
      <Row label="Última sincronización" value={s.lastSyncAt ? formatAgo(s.lastSyncAt, now) : '—'} />
      {s.lastError ? (
        <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">Último intento: {s.lastError}</Text>
      ) : null}
      {s.pending + s.review > 0 ? (
        <Pressable
          onPress={() => {
            onNavigate?.();
            router.push('/settings/pending');
          }}
          accessibilityRole="button"
          className="mt-4 min-h-12 items-center justify-center rounded-xl border border-primary bg-white dark:bg-gray-800"
        >
          <Text className="text-base font-semibold text-accent">
            {s.review > 0 ? `Ver por revisar (${s.review}) y pendientes` : `Ver pendientes (${s.pending})`}
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={() => void syncNow({ force: true })}
        disabled={s.syncing}
        accessibilityRole="button"
        accessibilityState={{ disabled: s.syncing }}
        className="mt-4 min-h-12 items-center justify-center rounded-xl bg-primary"
      >
        <Text className="text-base font-semibold text-on-primary">{s.syncing ? 'Sincronizando…' : 'Sincronizar'}</Text>
      </Pressable>
    </View>
  );
}

function SyncSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/40" onPress={onClose} accessibilityLabel="Cerrar">
        <Pressable className="rounded-t-2xl bg-white p-5 pb-8 dark:bg-gray-800" onPress={() => {}}>
          <Text className="mb-2 text-lg font-bold text-gray-900 dark:text-gray-100">Sincronización</Text>
          <SyncDetails onNavigate={onClose} />
          <Pressable onPress={onClose} accessibilityRole="button" className="mt-2 min-h-11 items-center justify-center">
            <Text className="text-sm font-medium text-accent">Cerrar</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
