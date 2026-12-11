import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency } from '@/lib/format';
import { alertDialog, confirmDialog } from '@/lib/dialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import type { DebitAccount, TransferResponse } from '@finanzapp/contracts';
import {
  enqueueRegistration,
  newIdempotencyKey,
  replaceRegistration,
  submitRegistration,
  useOfflineData,
  usePendings,
  type Registration,
} from '@/offline/runtime';
import { accountsFromBundle } from '@/offline/selectors';
import { accountDeltaCents, accountShortfallWarning, fromCents, toCents, type ParsedPending } from '@/offline/pendingEffects';
import { draftStr, usePendingDraft } from '@/offline/usePendingDraft';
import { DraftBanner } from '@/components/offline/DraftBanner';
import { WithPendings } from '@/components/offline/PendingRow';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function AccountPicker({
  accounts,
  selected,
  exclude,
  onSelect,
  pendings,
}: {
  accounts: DebitAccount[];
  selected: string | null;
  exclude?: string | null;
  onSelect: (id: string) => void;
  pendings: ParsedPending[];
}) {
  return (
    <View className="mb-4">
      {accounts
        .filter((a) => a.id !== exclude)
        .map((a) => (
          <TouchableOpacity
            key={a.id}
            onPress={() => onSelect(a.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: selected === a.id }}
            className={`mb-2 flex-row items-center justify-between rounded-lg border px-4 py-3 ${selected === a.id ? 'border-primary bg-primary/10' : 'border-control bg-white dark:bg-gray-800'}`}
          >
            <Text className="text-base text-gray-900 dark:text-gray-100">
              {a.name}
            </Text>
            <View className="items-end">
              <Text className="text-sm text-gray-500 dark:text-gray-400">
                {formatCurrency(a.total_balance)}
              </Text>
              <WithPendings
                confirmed={a.total_balance}
                projected={fromCents(toCents(a.total_balance) + accountDeltaCents(pendings, a.id))}
              />
            </View>
          </TouchableOpacity>
        ))}
    </View>
  );
}

// Fase 6-3: también sin conexión (cuentas de la caché; queda pendiente) y en
// modo "editar pendiente" / "corregir y reenviar". En línea manda la
// Idempotency-Key; si no hay respuesta, se encola con la misma.
export default function TransferScreen() {
  const { from, pendingId } = useLocalSearchParams<{ from?: string; pendingId?: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { offline, bundle } = useOfflineData();
  const { active } = usePendings();
  const draft = usePendingDraft(pendingId);
  const idemKey = useRef(newIdempotencyKey()).current;

  const accountsQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNTS,
    queryFn: debitApi.getAccounts,
    enabled: !offline,
  });

  const [fromId, setFromId] = useState<string | null>(draftStr(draft, 'from_account_id') || from || null);
  const [toId, setToId] = useState<string | null>(draftStr(draft, 'to_account_id') || null);
  const [amount, setAmount] = useState(draftStr(draft, 'amount'));
  const [date, setDate] = useState(draftStr(draft, 'transaction_date', todayLocal()));
  const [error, setError] = useState('');
  const [queued, setQueued] = useState(false);

  const registration = (): Registration => ({
    type: 'transfer',
    endpoint: '/api/debit/accounts/transfer',
    body: {
      from_account_id: fromId as string,
      to_account_id: toId as string,
      amount: Number(amount),
      transaction_date: date,
    },
  });

  function queuedAndBack() {
    setQueued(true);
    setTimeout(() => router.back(), 1500);
  }

  const mutation = useMutation({
    mutationFn: () => submitRegistration<TransferResponse>(idemKey, registration()),
    onSuccess: (r) => {
      if (r.queued) return queuedAndBack();
      void afterOperation(); // Fase 8b-1: refresco centralizado
      if (r.data.sub_account_created) {
        alertDialog(
          'Excedente creado',
          `Se creó un excedente automáticamente porque el saldo superó el tope de ${r.data.to_account.name}. Configura su tasa de rendimiento.`,
        );
      }
      router.dismissAll();
    },
    onError: (e) => {
      const data = (e as AxiosError<{ code?: string; message?: unknown }>).response?.data;
      setError(
        data?.code === 'INSUFFICIENT_FUNDS'
          ? 'Saldo insuficiente en la cuenta origen.'
          : typeof data?.message === 'string'
            ? data.message
            : 'No se pudo realizar la transferencia',
      );
    },
  });

  const accounts = offline && bundle ? accountsFromBundle(bundle) : accountsQ.data;
  if (!accounts && accountsQ.isLoading && !offline) return <LoadingSpinner message="Cargando cuentas…" />;
  if (!accounts)
    return (
      <ErrorView
        message={offline ? 'Sin conexión y aún no hay cuentas guardadas en este teléfono' : 'No se pudieron cargar las cuentas'}
        onRetry={() => accountsQ.refetch()}
      />
    );

  const others = active.filter((p) => p.op.id !== draft?.op.id);
  const fromAcc = accounts.find((a) => a.id === fromId);
  const toAcc = accounts.find((a) => a.id === toId);
  const amountNum = Number(amount);
  // Sin conexión: saldo de la caché MENOS los pendientes (el real puede diferir).
  const withP = (a: DebitAccount) => Number(fromCents(toCents(a.total_balance) + (offline ? accountDeltaCents(others, a.id) : 0)));
  const fromBalance = fromAcc ? withP(fromAcc) : 0;
  const overspend = !!fromAcc && amountNum > fromBalance;

  const canSubmit =
    !!fromId && !!toId && fromId !== toId && amountNum > 0 && !mutation.isPending && !queued;

  async function onSubmit() {
    setError('');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Fecha inválida (YYYY-MM-DD)');
    // Aviso sin bloqueo (decisión de la Fase 6-3).
    if ((offline || draft) && fromAcc) {
      const warn = accountShortfallWarning(fromAcc.total_balance, active, fromAcc.id, amountNum, draft?.op.id);
      if (warn && !(await confirmDialog('La cuenta quedaría en negativo', warn, { confirmText: 'Guardar de todos modos', cancelText: 'Revisar', destructive: false }))) {
        return;
      }
    }
    try {
      if (draft) {
        await replaceRegistration(draft.op.id, registration());
        router.back();
        return;
      }
      if (offline) {
        await enqueueRegistration(idemKey, registration());
        queuedAndBack();
        return;
      }
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    mutation.mutate();
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-4">
      <DraftBanner draft={draft} />
      {queued ? (
        <View className="mb-4 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
          <Text className="text-sm text-warning">Sin conexión. Quedó guardado y se registrará al volver la conexión.</Text>
        </View>
      ) : null}

      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        Cuenta origen
      </Text>
      <AccountPicker
        accounts={accounts}
        selected={fromId}
        exclude={toId}
        onSelect={(id) => setFromId(id)}
        pendings={others}
      />

      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        Cuenta destino
      </Text>
      <AccountPicker
        accounts={accounts}
        selected={toId}
        exclude={fromId}
        onSelect={(id) => setToId(id)}
        pendings={others}
      />

      <View className="mb-4">
        <AppInput
          label="Monto"
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Fecha (YYYY-MM-DD)"
          autoCapitalize="none"
          value={date}
          onChangeText={setDate}
        />
      </View>

      {fromAcc && toAcc && amountNum > 0 ? (
        <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
          <Text className="text-sm text-gray-600 dark:text-gray-300">
            De {fromAcc.name} ({formatCurrency(fromBalance - amountNum)} restante{offline ? ', según los datos guardados' : ''})
          </Text>
          <Text className="text-sm text-gray-600 dark:text-gray-300">
            A {toAcc.name} ({formatCurrency(withP(toAcc) + amountNum)} resultante)
          </Text>
          {overspend ? (
            <Text className="mt-1 text-sm text-danger">
              ⚠️ El monto supera el saldo de la cuenta origen
            </Text>
          ) : null}
        </View>
      ) : null}

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className={`rounded-lg py-3 ${canSubmit ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-700'}`}
        onPress={() => void onSubmit()}
        disabled={!canSubmit}
        accessibilityState={{ disabled: !canSubmit }}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            {draft ? 'Guardar cambios' : offline ? 'Guardar traspaso pendiente' : 'Transferir'}
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}
