import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmEndpoint, skipEndpoint } from '@/api/endpoints/recurring';
import { QUERY_KEYS } from '@/constants/config';
import { categoryLabel } from '@/constants/categories';
import { confirmDialog } from '@/lib/dialog';
import { formatCurrency, formatDate } from '@/lib/format';
import { AppInput } from '@/components/ui/AppInput';
import { EmptyState } from '@/components/ui/EmptyState';
import { DraftBanner } from '@/components/offline/DraftBanner';
import {
  enqueueRegistration,
  newIdempotencyKey,
  replaceRegistration,
  submitRegistration,
  type Registration,
} from '@/offline/runtime';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { useRecurringPending, useRecurringTemplate } from '@/offline/useRecurring';
import { labelOf } from '@/lib/labelOf';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — confirmar (u omitir) una ocurrencia recurrente: cuenta/tarjeta,
// categoría y descripción de la plantilla; monto prellenado si es fijo y
// obligatorio si es variable; fecha editable. Sin conexión entra a la cola con su
// Idempotency-Key (un 409 ALREADY_CONFIRMED irá a "Por revisar"). También edita
// un pendiente (pendingId) o corrige un "por revisar".
// ─────────────────────────────────────────────────────────────────────────

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const KIND: Record<string, string> = {
  debit_expense: 'Gasto de débito',
  debit_deposit: 'Depósito',
  credit_purchase: 'Compra con tarjeta',
  transfer: 'Traspaso',
  plan_contribution: 'Aportación a meta', // Fase 8b-1 (virtual)
  loan_payment: 'Pago de préstamo', // Fase 9-1
};

export default function ConfirmRecurringScreen() {
  const { template: templateId, date: due, pendingId } = useLocalSearchParams<{ template?: string; date?: string; pendingId?: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const draft = usePendingDraft(pendingId);
  const { items, offline } = useRecurringPending();
  const t = useRecurringTemplate(templateId, items);
  const occurrence = items.find((o) => o.template_id === templateId && o.due_date === due) ?? null;
  const idemKey = useRef(newIdempotencyKey()).current;
  const today = todayLocal();

  const [amount, setAmount] = useState(draftStr(draft, 'amount', t?.amount ?? ''));
  const [date, setDate] = useState(draftStr(draft, 'date', due && due > today ? today : (due ?? today)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);

  if (!templateId || !due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    return <EmptyState icon="⚠️" title="Aviso inválido" subtitle="No se encontró la fecha a confirmar." />;
  }
  if (!t) {
    return (
      <EmptyState
        icon="📡"
        title="Plantilla no disponible"
        subtitle={offline ? 'Conéctate una vez para guardar tus recurrentes en este teléfono.' : 'La plantilla ya no existe o se eliminó.'}
      />
    );
  }
  const variable = t.amount === null;
  // Fase 9-1: el pago de un préstamo es la cuota de su tabla (el servidor la separa en capital, interés e IVA).
  const isLoan = t.kind === 'loan_payment';
  // Fase 10a-2: la renta de un inmueble (depósito "Rentas" que siempre se confirma).
  const source = t.rental ? `${t.account?.name} · renta: ${t.rental.name}` : t.kind === 'plan_contribution' ? `Meta: ${t.plan?.name ?? '—'}` : t.kind === 'loan_payment' ? `${t.account?.name} · préstamo: ${t.loan?.name ?? '—'}` : t.kind === 'credit_purchase' ? `${t.card?.name} · crédito` : t.kind === 'transfer' ? `${t.account?.name} → ${t.to_account?.name}` : t.account?.name;

  function done() {
    void afterOperation(); // Fase 8b-1: refresco centralizado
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
      done();
      router.back();
    } catch (e) {
      const data = (e as AxiosError<{ code?: string; message?: unknown }>).response?.data;
      setError(typeof data?.message === 'string' ? data.message : (e as Error).message || 'No se pudo registrar');
    } finally {
      setBusy(false);
    }
  }

  function onConfirm() {
    if (isLoan) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Fecha inválida (YYYY-MM-DD)');
      return void send({ type: 'recurring_confirm', endpoint: confirmEndpoint(t!.id, due!), body: { date } });
    }
    const clean = amount.replace(/,/g, '').trim();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(clean) || Number(clean) <= 0) return setError('El monto debe ser mayor a 0 (máx. 2 decimales)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Fecha inválida (YYYY-MM-DD)');
    void send({ type: 'recurring_confirm', endpoint: confirmEndpoint(t!.id, due!), body: { amount: Number(clean), date } });
  }

  async function onSkip() {
    if (!(await confirmDialog('Omitir esta fecha', `"${t!.description}" del ${formatDate(due!)} no se registrará. La plantilla sigue activa.`, { confirmText: 'Omitir', cancelText: 'Cancelar', destructive: true }))) {
      return;
    }
    void send({ type: 'recurring_skip', endpoint: skipEndpoint(t!.id, due!), body: {} });
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {queued ? (
        <View className="mb-4 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
          <Text className="text-sm text-warning">Sin conexión. Quedó guardado y se enviará al volver la conexión.</Text>
        </View>
      ) : null}

      <View className="mb-4 rounded-2xl border border-gray-100 bg-surface px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
        <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{t.description}</Text>
        <Text className="mt-1 text-sm text-gray-600 dark:text-gray-300">
          {t.rental ? 'Renta' : labelOf(KIND, t.kind, 'Movimiento')} · {source}
        </Text>
        <Text className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">
          Fecha: {formatDate(due)}
          {t.category ? ` · ${categoryLabel(t.category)}` : ''}
        </Text>
        {occurrence?.failure ? (
          <Text className="mt-1 text-sm text-warning">No se registró solo: {occurrence.failure.message}</Text>
        ) : null}
      </View>

      {isLoan ? (
        <View className="mb-4">
          <Text className="text-sm text-gray-600 dark:text-gray-300">Cuota de la tabla</Text>
          <Text className="text-xl font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(t.amount ?? '0')}</Text>
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Sale de {t.account?.name}. El capital no cuenta como gasto; el interés y su IVA sí.</Text>
        </View>
      ) : (
      <View className="mb-4">
        <AppInput
          label={variable ? 'Monto (variable)' : 'Monto'}
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
        />
        {!variable ? (
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Monto fijo de la plantilla ({formatCurrency(t.amount!)}); puedes ajustarlo solo esta vez.</Text>
        ) : null}
      </View>
      )}

      <View className="mb-4">
        <AppInput label="Fecha del movimiento (YYYY-MM-DD)" autoCapitalize="none" value={date} onChangeText={setDate} />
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
            {draft ? 'Guardar cambios' : offline ? 'Confirmar (se enviará al volver la conexión)' : 'Confirmar y registrar'}
          </Text>
        )}
      </TouchableOpacity>

      {!draft && !isLoan ? (
        <TouchableOpacity
          className="mt-3 min-h-11 items-center justify-center rounded-lg border border-control"
          onPress={() => void onSkip()}
          disabled={busy || queued}
          accessibilityRole="button"
        >
          <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200">Omitir esta fecha</Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
}
