import { useMemo, useRef, useState } from 'react';
import type { JobKind } from '@finanzapp/contracts';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { AxiosError } from 'axios';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUICK_SALE_ENDPOINT } from '@/api/endpoints/jobs';
import { QUERY_KEYS } from '@/constants/config';
import { breakdownBody, breakdownFromBody, breakdownPreview, clean, cleanOrigin, MONEY, type BreakdownInput } from '@/lib/jobMath';
import { AppInput } from '@/components/ui/AppInput';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { AccountChoice, BreakdownInputs, KindChoice, OriginInput, QueuedNotice, SwitchRow } from '@/components/income/IncomeFormParts';
import { enqueueRegistration, newIdempotencyKey, replaceRegistration, submitRegistration, useOfflineData, usePendings, type Registration } from '@/offline/runtime';
import { useJobs } from '@/offline/useJobs';
import { accountsFromBundle } from '@/offline/selectors';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — venta de servicio: trabajo + cobro en un paso (nace cobrado). El
// cliente es opcional (por nombre: si ya existe, se usa ese). Sin conexión entra a
// la cola con su Idempotency-Key: repetido = un solo trabajo y un solo cobro.
// Fase 11-2 — registro rápido de venta: tipo (servicio | artículo) y origen
// opcional con sugerencias (paquete de sincronización + ventas en la cola). Sin
// costo: la mercancía ya es un gasto (se liga en la web). La fuente la pone el
// servidor según el tipo (artículo → Venta).
// ─────────────────────────────────────────────────────────────────────────

/** Origen guardado en el cuerpo de una venta en la cola (JSON). */
function draftOrigin(body: string): string | null {
  try {
    const o = (JSON.parse(body) as { origin?: unknown }).origin;
    return typeof o === 'string' ? o : null;
  } catch {
    return null;
  }
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function QuickSaleScreen() {
  const { pendingId } = useLocalSearchParams<{ pendingId?: string }>();
  const router = useRouter();
  const { offline, bundle } = useOfflineData();
  const draft = usePendingDraft(pendingId);
  const accountsQ = useQuery({ queryKey: QUERY_KEYS.DEBIT_ACCOUNTS, queryFn: debitApi.getAccounts, enabled: !offline });
  const idemKey = useRef(newIdempotencyKey()).current;
  const today = todayLocal();
  const draftBreakdown = breakdownFromBody(draft?.body.breakdown);
  const [description, setDescription] = useState(draftStr(draft, 'description'));
  const [kind, setKind] = useState<JobKind>(draft?.body.kind === 'item' ? 'item' : 'service');
  const [origin, setOrigin] = useState(draftStr(draft, 'origin'));
  const jobs = useJobs();
  const { all: pendings } = usePendings();
  const knownOrigins = useMemo(
    () => [...(jobs.data?.origins ?? []), ...pendings.filter((p) => p.type === 'job_quick_sale').map((p) => draftOrigin(p.op.body))],
    [jobs.data, pendings],
  );
  const [client, setClient] = useState(draftStr(draft, 'client_name'));
  const [invoiced, setInvoiced] = useState(draft?.body.invoiced === true);
  const [withBreakdown, setWithBreakdown] = useState(Boolean(draftBreakdown));
  const [breakdown, setBreakdown] = useState<BreakdownInput>(draftBreakdown ?? { subtotal: '', vat: '', isr: '', vatWithheld: '' });
  const [net, setNet] = useState(draftStr(draft, 'net_amount'));
  const [date, setDate] = useState(draftStr(draft, 'date', today));
  const [accountId, setAccountId] = useState<string | null>(draftStr(draft, 'account_id') || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const accounts = (offline && bundle ? accountsFromBundle(bundle) : accountsQ.data) ?? [];
  const useBreakdown = invoiced && withBreakdown;
  const preview = useBreakdown ? breakdownPreview(breakdown) : null;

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
    if (!description.trim()) return setError(kind === 'item' ? 'Describe el artículo' : 'Describe el servicio');
    const amount = useBreakdown ? (preview?.net ?? '') : clean(net);
    if (useBreakdown && !preview) return setError('Subtotal mayor a 0; IVA y retenciones con máximo 2 decimales');
    if (!MONEY.test(amount) || Number(amount) <= 0) return setError('El neto debe ser mayor a 0 (máx. 2 decimales)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return setError('Fecha de hoy o anterior (YYYY-MM-DD)');
    if (!accountId) return setError('Elige la cuenta destino');
    void send({
      type: 'job_quick_sale',
      endpoint: QUICK_SALE_ENDPOINT,
      body: {
        description: description.trim(),
        kind,
        origin: cleanOrigin(origin),
        ...(client.trim() ? { client_name: client.trim() } : {}),
        account_id: accountId,
        date,
        net_amount: Number(amount),
        invoiced,
        breakdown: useBreakdown ? breakdownBody(breakdown) : null,
      },
    });
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {queued ? <QueuedNotice /> : null}
      <KindChoice value={kind} onChange={setKind} />
      <View className="mb-4">
        <AppInput label="Qué vendiste" placeholder={kind === 'item' ? 'Ej. Audífonos' : 'Ej. Reparación de laptop'} value={description} onChangeText={setDescription} maxLength={255} />
      </View>
      <OriginInput value={origin} onChange={setOrigin} known={knownOrigins} />
      <View className="mb-4">
        <AppInput label="Cliente (opcional)" placeholder="Nombre" value={client} onChangeText={setClient} maxLength={100} />
      </View>
      <SwitchRow label="Con factura" value={invoiced} onChange={setInvoiced} />
      {invoiced ? <SwitchRow label="Con desglose de factura" hint="Subtotal, IVA y retenciones; el neto se calcula." value={withBreakdown} onChange={setWithBreakdown} /> : null}
      {useBreakdown ? (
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
          <Text className="text-center text-base font-semibold text-on-primary">{draft ? 'Guardar cambios' : offline ? 'Registrar (se enviará al volver la conexión)' : 'Registrar venta'}</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
