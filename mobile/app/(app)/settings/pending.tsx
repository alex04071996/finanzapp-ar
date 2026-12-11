import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { fromCents, type ParsedPending } from '@/offline/pendingEffects';
import { reasonFor, TYPE_LABEL } from '@/offline/reasons';
import { replaceRegistration, syncNow, usePendings, useSyncStore } from '@/offline/runtime';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { confirmDiscard, openEditor, PendingRow } from '@/components/offline/PendingRow';
import { alertDialog } from '@/lib/dialog';
import { labelOf } from '@/lib/labelOf';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-3 — "Pendientes": lo rechazado por el servidor (por revisar, con su
// motivo) y lo que falta por enviar. Acciones: corregir y reenviar (formulario
// precargado), reintentar sin cambios y descartar (con confirmación). Todo
// reenvío usa una Idempotency-Key NUEVA. Se llega desde el indicador y desde el
// aviso de cierre de sesión.
// ─────────────────────────────────────────────────────────────────────────

function ActionButton({ label, onPress, tone = 'primary' }: { label: string; onPress: () => void; tone?: 'primary' | 'plain' | 'danger' }) {
  const cls =
    tone === 'primary'
      ? 'bg-primary'
      : tone === 'danger'
        ? 'border border-danger/40 bg-white dark:bg-gray-800'
        : 'border border-control bg-white dark:bg-gray-800';
  const text = tone === 'primary' ? 'text-on-primary' : tone === 'danger' ? 'text-danger' : 'text-gray-800 dark:text-gray-100';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" className={`mt-2 min-h-11 items-center justify-center rounded-lg px-3 ${cls}`}>
      <Text className={`text-sm font-semibold ${text}`}>{label}</Text>
    </Pressable>
  );
}

function ReviewCard({ p }: { p: ParsedPending }) {
  const router = useRouter();
  const reason = reasonFor(p.op.last_error_code, p.op.last_error_message);
  const canFix = p.type !== 'legacy';

  async function retry() {
    try {
      await replaceRegistration(p.op.id, {});
    } catch (e) {
      await alertDialog('No se pudo reintentar', (e as Error).message);
    }
  }

  const fix = canFix ? <ActionButton key="fix" label="Corregir y reenviar" onPress={() => void openEditor(p, router)} /> : null;
  const again = <ActionButton key="retry" label="Reintentar sin cambios" tone={reason.suggest === 'retry' ? 'primary' : 'plain'} onPress={() => void retry()} />;
  const discard = <ActionButton key="discard" label="Descartar" tone="danger" onPress={() => confirmDiscard(p)} />;
  // Orden según lo que conviene para su motivo (RejectionActionMap).
  const actions = reason.suggest === 'discard' ? [discard, again, fix] : reason.suggest === 'retry' ? [again, fix, discard] : [fix, again, discard];

  return (
    <AppCard className="mb-3">
      <View className="flex-row items-start justify-between">
        <View className="mr-3 flex-1">
          <Text className="text-xs font-semibold uppercase text-danger">{reason.title}</Text>
          <Text className="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100" numberOfLines={2}>
            {p.description || labelOf(TYPE_LABEL, p.type, 'Registro')}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {labelOf(TYPE_LABEL, p.type, 'Registro')} · {formatDate(p.date)}
          </Text>
        </View>
        <Text className="text-base font-bold tabular-nums text-gray-900 dark:text-gray-100">{formatCurrency(fromCents(p.amountCents))}</Text>
      </View>
      <Text className="mt-2 text-sm text-gray-700 dark:text-gray-200">{reason.detail}</Text>
      {p.op.last_attempt_at ? (
        <Text className="mt-1 text-xs text-gray-400 dark:text-gray-500">Último intento: {formatDateTime(p.op.last_attempt_at)}</Text>
      ) : null}
      {actions}
    </AppCard>
  );
}

export default function PendingScreen() {
  const router = useRouter();
  const { active, review } = usePendings();
  const syncing = useSyncStore((s) => s.syncing);
  const offline = useSyncStore((s) => s.connection === 'offline');

  if (active.length === 0 && review.length === 0) {
    return <EmptyState icon="✅" title="Todo sincronizado" subtitle="No hay registros pendientes ni por revisar." />;
  }

  return (
    <ScrollView className="flex-1 bg-surface dark:bg-gray-900" contentContainerClassName="p-4 pb-12">
      {review.length > 0 ? (
        <>
          <SectionHeader title={`Por revisar (${review.length})`} />
          <Text className="mb-2 text-xs text-gray-600 dark:text-gray-300">
            El servidor no los aceptó. Nada se descarta solo: corrígelos, reintenta o descártalos.
          </Text>
          {review.map((p) => (
            <ReviewCard key={p.op.id} p={p} />
          ))}
        </>
      ) : null}

      {active.length > 0 ? (
        <>
          <SectionHeader title={`Pendientes de enviar (${active.length})`} />
          <View className="overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
            {active.map((p) => (
              <PendingRow key={p.op.id} p={p} router={router} />
            ))}
          </View>
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {offline ? 'Se enviarán al volver la conexión.' : 'Se envían en orden; toca uno para editarlo o borrarlo.'}
          </Text>
          <ActionButton label={syncing ? 'Sincronizando…' : 'Sincronizar ahora'} onPress={() => void syncNow({ force: true })} />
        </>
      ) : null}
    </ScrollView>
  );
}
