import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { jobPaymentEndpoint } from '@/api/endpoints/jobs';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency, formatDate } from '@/lib/format';
import { breakdownBody, breakdownFromBody, breakdownPreview, clean, MONEY, toCentsStr, type BreakdownInput } from '@/lib/jobMath';
import { AppInput } from '@/components/ui/AppInput';
import { EmptyState } from '@/components/ui/EmptyState';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { AccountChoice, BreakdownInputs, QueuedNotice, SwitchRow } from '@/components/income/IncomeFormParts';
import { enqueueRegistration, newIdempotencyKey, replaceRegistration, submitRegistration, useOfflineData, type Registration } from '@/offline/runtime';
import { accountsFromBundle } from '@/offline/selectors';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { useJobDetail } from '@/offline/useJobs';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — registrar el cobro de un trabajo abierto: neto recibido a una cuenta
// y, si el trabajo tiene factura, el desglose opcional (el neto se calcula). Sin
// conexión entra a la cola con su Idempotency-Key (repetido = un solo cobro; si
// el trabajo ya se cobró → 409 JOB_NOT_OPEN que se descarta). También edita un
// pendiente (pendingId).
// ─────────────────────────────────────────────────────────────────────────

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function JobPaymentScreen() {
  const { job: jobId, pendingId } = useLocalSearchParams<{ job?: string; pendingId?: string }>();
  const router = useRouter();
  const { offline, bundle } = useOfflineData();
  const draft = usePendingDraft(pendingId);
  const job = useJobDetail(jobId ?? '');
  const accountsQ = useQuery({ queryKey: QUERY_KEYS.DEBIT_ACCOUNTS, queryFn: debitApi.getAccounts, enabled: !offline });
  const idemKey = useRef(newIdempotencyKey()).current;
  const today = todayLocal();
  const draftBreakdown = breakdownFromBody(draft?.body.breakdown);
  const [withBreakdown, setWithBreakdown] = useState(Boolean(draftBreakdown));
  const [breakdown, setBreakdown] = useState<BreakdownInput>(draftBreakdown ?? { subtotal: '', vat: '', isr: '', vatWithheld: '' });
  const [net, setNet] = useState(draftStr(draft, 'net_amount'));
  const [date, setDate] = useState(draftStr(draft, 'date', today));
  const [accountId, setAccountId] = useState<string | null>(draftStr(draft, 'account_id') || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);

  const j = job.data;
  if (!jobId) return <EmptyState icon="⚠️" title="Trabajo inválido" subtitle="No se encontró el trabajo." />;
  if (!j && !draft) {
    return (
      <EmptyState
        icon="📋"
        title="Trabajo no disponible"
        subtitle={offline ? 'Sin conexión y sin este trabajo en lo guardado. Conéctate para actualizar.' : job.loading ? 'Cargando…' : 'No se encontró el trabajo.'}
      />
    );
  }
  if (j && j.status !== 'open' && !draft) return <EmptyState icon="✅" title="Nada por cobrar" subtitle="Este trabajo ya está cobrado o cancelado." />;
  const accounts = (offline && bundle ? accountsFromBundle(bundle) : accountsQ.data) ?? [];
  const invoiced = j?.invoiced ?? Boolean(draftBreakdown);
  const preview = withBreakdown ? breakdownPreview(breakdown) : null;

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

  function onSubmit() {
    const amount = withBreakdown ? (preview?.net ?? '') : clean(net);
    if (withBreakdown && !preview) return setError('Subtotal mayor a 0; IVA y retenciones con máximo 2 decimales');
    if (!MONEY.test(amount) || Number(amount) <= 0) return setError('El neto debe ser mayor a 0 (máx. 2 decimales)');
    const covered = withBreakdown ? preview!.covered : amount;
    if (j && toCentsStr(covered) > toCentsStr(j.receivable)) return setError(`El cobro cubre ${formatCurrency(covered)} y lo pendiente es ${formatCurrency(j.receivable)}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return setError('Fecha de hoy o anterior (YYYY-MM-DD)');
    if (!accountId) return setError('Elige la cuenta destino');
    void send({
      type: 'job_payment',
      endpoint: jobPaymentEndpoint(jobId!),
      body: { account_id: accountId, date, net_amount: Number(amount), breakdown: withBreakdown ? breakdownBody(breakdown) : null, description: `Cobro: ${j?.description ?? draftStr(draft, 'description').replace(/^Cobro: /, '')}` },
    });
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {queued ? <QueuedNotice /> : null}
      {j ? (
        <View className="mb-4 rounded-2xl border border-gray-100 bg-surface px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{j.description}</Text>
          {j.client ? <Text className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">{j.client.name}</Text> : null}
          <Text className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">
            Por cobrar {formatCurrency(j.receivable)} de {formatCurrency(j.agreed_amount)}
            {j.next_expected ? ` · próximo ${formatDate(j.next_expected.due_date)}` : ''}
          </Text>
        </View>
      ) : null}

      {invoiced ? <SwitchRow label="Con desglose de factura" hint="Subtotal, IVA y retenciones; el neto se calcula." value={withBreakdown} onChange={setWithBreakdown} /> : null}
      {withBreakdown ? (
        <BreakdownInputs value={breakdown} onChange={setBreakdown} />
      ) : (
        <View className="mb-4">
          <AppInput label="Neto recibido" placeholder="0.00" keyboardType="decimal-pad" value={net} onChangeText={setNet} />
        </View>
      )}
      <View className="mb-4">
        <AppInput label="Fecha (YYYY-MM-DD)" autoCapitalize="none" value={date} onChangeText={setDate} />
      </View>
      <AccountChoice accounts={accounts} selected={accountId} onSelect={setAccountId} />

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}
      <TouchableOpacity
        className={`rounded-lg py-3 ${busy || queued ? 'bg-gray-300 dark:bg-gray-700' : 'bg-primary'}`}
        onPress={onSubmit}
        disabled={busy || queued}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy || queued }}
      >
        {busy ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">{draft ? 'Guardar cambios' : offline ? 'Registrar (se enviará al volver la conexión)' : 'Registrar cobro'}</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
