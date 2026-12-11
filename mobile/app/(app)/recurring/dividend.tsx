import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { confirmDividendEndpoint, skipDividendEndpoint } from '@/api/endpoints/brokers';
import { confirmDialog } from '@/lib/dialog';
import { formatCurrency, formatDate, formatPrice, formatQty } from '@/lib/format';
import { AppInput } from '@/components/ui/AppInput';
import { EmptyState } from '@/components/ui/EmptyState';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { enqueueRegistration, newIdempotencyKey, replaceRegistration, submitRegistration, type Registration } from '@/offline/runtime';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { useExpectedDividends } from '@/offline/useExpectedDividends';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — confirmar (u omitir) un dividendo esperado: neto real prellenado
// con el estimado; bruto y retención opcionales. Se abona al efectivo de la casa
// de bolsa (no es ingreso hasta que se retira). Sin conexión entra a la cola con su
// Idempotency-Key (repetido = un solo abono; ya resuelto → 409 que se descarta).
// También edita un pendiente (pendingId).
// ─────────────────────────────────────────────────────────────────────────

const KEY = /^([0-9a-f-]{36}):([0-9a-f-]{36}):(\d{4}-(?:0[1-9]|1[0-2]))$/;
const MONEY4 = /^\d{1,10}(\.\d{1,4})?$/;
const clean = (s: string) => s.replace(/,/g, '').trim();

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function ConfirmDividendScreen() {
  const { key, pendingId } = useLocalSearchParams<{ key?: string; pendingId?: string }>();
  const router = useRouter();
  const draft = usePendingDraft(pendingId);
  const { items, offline } = useExpectedDividends();
  const m = key ? KEY.exec(key) : null;
  // Al editar un pendiente, la ocurrencia ya no está en la lista (está en la cola).
  const item = items.find((o) => o.key === key) ?? null;
  const idemKey = useRef(newIdempotencyKey()).current;
  const today = todayLocal();
  // null = sin tocar: toma el estimado cuando llega la lista (o el del pendiente).
  const [netInput, setNet] = useState<string | null>(null);
  const net = netInput ?? draftStr(draft, 'net', item?.estimated ?? '');
  const [withheld, setWithheld] = useState(draftStr(draft, 'withheld', ''));
  const [gross, setGross] = useState(draftStr(draft, 'gross', ''));
  const [dateInput, setDate] = useState<string | null>(null);
  const date = dateInput ?? draftStr(draft, 'date', item && item.due_date <= today ? item.due_date : today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);

  if (!m) return <EmptyState icon="⚠️" title="Aviso inválido" subtitle="No se encontró el dividendo a confirmar." />;
  const [, brokerId, instrumentId, month] = m as unknown as [string, string, string, string];
  if (!item && !draft) {
    return (
      <EmptyState
        icon="✅"
        title="Nada por confirmar"
        subtitle={offline ? 'Sin conexión y sin este dividendo en lo guardado. Conéctate para actualizar.' : 'Este dividendo ya se confirmó u omitió, o aún no llega su fecha.'}
      />
    );
  }

  async function send(r: Registration) {
    setError('');
    setBusy(true);
    try {
      if (draft) {
        await replaceRegistration(draft.op.id, r);
        router.back();
        return;
      }
      if (offline) {
        await enqueueRegistration(idemKey, r);
        setQueued(true);
        setTimeout(() => router.back(), 1500);
        return;
      }
      const res = await submitRegistration(idemKey, r);
      if (res.queued) {
        setQueued(true);
        setTimeout(() => router.back(), 1500);
        return;
      }
      void afterOperation();
      router.back();
    } catch (e) {
      const data = (e as AxiosError<{ message?: unknown }>).response?.data;
      setError(typeof data?.message === 'string' ? data.message : (e as Error).message || 'No se pudo registrar');
    } finally {
      setBusy(false);
    }
  }

  function onConfirm() {
    const n = clean(net);
    const w = clean(withheld);
    const g = clean(gross);
    if (!MONEY4.test(n) || Number(n) <= 0) return setError('El neto debe ser mayor a 0 (máx. 4 decimales)');
    if (w && !MONEY4.test(w)) return setError('La retención debe ser 0 o más (máx. 4 decimales)');
    if (g && (!MONEY4.test(g) || Number(g) <= 0)) return setError('El bruto debe ser mayor a 0 (máx. 4 decimales)');
    if (g && Number(g) < Number(n)) return setError('El bruto no puede ser menor que el neto');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return setError('Fecha de hoy o anterior (YYYY-MM-DD)');
    void send({
      type: 'dividend_confirm',
      endpoint: confirmDividendEndpoint(brokerId),
      body: { instrument_id: instrumentId, month, net: Number(n), date, ...(w ? { withheld: Number(w) } : {}), ...(g ? { gross: Number(g) } : {}) },
    });
  }

  async function onSkip() {
    const what = item ? `${item.instrument.ticker} en ${item.broker.name}` : 'este dividendo';
    if (!(await confirmDialog('Omitir dividendo', `No se registrará ${what}. Deja de aparecer por confirmar.`, { confirmText: 'Omitir', cancelText: 'Cancelar', destructive: true }))) return;
    void send({ type: 'dividend_skip', endpoint: skipDividendEndpoint(brokerId), body: { instrument_id: instrumentId, month } });
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {queued ? (
        <View className="mb-4 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
          <Text className="text-sm text-warning">Sin conexión. Quedó guardado y se enviará al volver la conexión.</Text>
        </View>
      ) : null}

      {item ? (
        <View className="mb-4 rounded-2xl border border-gray-100 bg-surface px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">Dividendo de {item.instrument.ticker}</Text>
          <Text className="mt-1 text-sm text-gray-600 dark:text-gray-300">{item.broker.name}</Text>
          <Text className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">
            Fecha estimada: {formatDate(item.due_date)} · {formatQty(item.titles)} títulos × {formatPrice(item.per_share)}
          </Text>
          <Text className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">Estimado: {formatCurrency(item.estimated)}</Text>
        </View>
      ) : null}

      <View className="mb-4">
        <AppInput label="Neto recibido" placeholder="0.00" keyboardType="decimal-pad" value={net} onChangeText={setNet} />
        <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Lo que realmente llegó a la casa de bolsa. Solo cuenta como ingreso cuando lo retiras al banco.
        </Text>
      </View>
      <View className="mb-4 flex-row gap-3">
        <View className="flex-1">
          <AppInput label="Retención (opcional)" placeholder="0.00" keyboardType="decimal-pad" value={withheld} onChangeText={setWithheld} />
        </View>
        <View className="flex-1">
          <AppInput label="Bruto (opcional)" placeholder="0.00" keyboardType="decimal-pad" value={gross} onChangeText={setGross} />
        </View>
      </View>
      <View className="mb-4">
        <AppInput label="Fecha (YYYY-MM-DD)" autoCapitalize="none" value={date} onChangeText={setDate} />
      </View>

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className={`rounded-lg py-3 ${busy || queued ? 'bg-gray-300 dark:bg-gray-700' : 'bg-primary'}`}
        onPress={onConfirm}
        disabled={busy || queued}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy || queued }}
      >
        {busy ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            {draft ? 'Guardar cambios' : offline ? 'Confirmar (se enviará al volver la conexión)' : 'Confirmar dividendo'}
          </Text>
        )}
      </TouchableOpacity>
      {!draft ? (
        <TouchableOpacity className="mt-3 min-h-11 justify-center py-3" onPress={() => void onSkip()} disabled={busy || queued} accessibilityRole="button">
          <Text className="text-center text-base text-gray-600 dark:text-gray-300">Omitir</Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
}
