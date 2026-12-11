import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { debitApi } from '@/api/endpoints/debit';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency, formatMonthYear } from '@/lib/format';
import { alertDialog } from '@/lib/dialog';
import { AppCard } from '@/components/ui/AppCard';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { AppInput } from '@/components/ui/AppInput';
import type {
  ClosePeriodResponse,
  DifferenceType,
} from '@finanzapp/contracts';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
import { afterOperation } from '@/offline/refresh';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

const DIFF_OPTIONS: { value: DifferenceType; label: string }[] = [
  { value: 'unregistered_expense', label: 'Gasto no registrado' },
  { value: 'unregistered_deposit', label: 'Depósito no registrado' },
  { value: 'undefined', label: 'No sé / Indefinido' },
];

// Fila de clasificación de una diferencia (paso 3) — solo selección local,
// el guardado ocurre en bloque con el botón global.
function ClassifyRow({
  accountName,
  difference,
  selected,
  onSelect,
  notes,
  onNotesChange,
}: {
  accountName: string;
  difference: string;
  selected: DifferenceType | null;
  onSelect: (v: DifferenceType) => void;
  notes: string;
  onNotesChange: (v: string) => void;
}) {
  return (
    <AppCard className="mb-3">
      <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
        {accountName}: diferencia {formatCurrency(difference)}
      </Text>
      <Text className="mb-2 mt-2 text-sm text-gray-600 dark:text-gray-300">
        ¿A qué se debe?
      </Text>
      {DIFF_OPTIONS.map((o) => (
        <TouchableOpacity
          key={o.value}
          onPress={() => onSelect(o.value)}
          className={`mb-2 rounded-lg border px-3 py-2 ${selected === o.value ?'border-primary bg-primary/10' :'border-control'}`}
        >
          <Text
            className={
              selected === o.value
                ? 'text-accent'
                : 'text-gray-700 dark:text-gray-300'
            }
          >
            {o.label}
          </Text>
        </TouchableOpacity>
      ))}
      <View>
        <AppInput
          placeholder="Nota (opcional)"
          value={notes}
          onChangeText={onNotesChange}
        />
      </View>
    </AppCard>
  );
}

function ClosePeriodScreen() {
  const router = useRouter();
  const qc = useQueryClient();

  const periodQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_PERIOD,
    queryFn: debitApi.getCurrentPeriod,
  });
  const accountsQ = useQuery({
    queryKey: QUERY_KEYS.DEBIT_ACCOUNTS,
    queryFn: debitApi.getAccounts,
  });

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reported, setReported] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ClosePeriodResponse | null>(null);
  const [selections, setSelections] = useState<
    Record<string, DifferenceType | null>
  >({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const accounts = (accountsQ.data ?? []).filter((a) => !a.is_sub_account);

  const closeMutation = useMutation({
    mutationFn: () =>
      debitApi.closePeriod({
        account_balances: accounts.map((a) => ({
          account_id: a.id,
          reported_balance: Number(reported[a.id] ?? a.current_balance),
        })),
      }),
    onSuccess: (data) => {
      setResult(data);
      void afterOperation(); // Fase 8b-1: refresco centralizado
      setStep(3);
    },
  });

  async function handleSaveAll() {
    if (!result) return;
    const cuentasConSeleccion = result.reconciliation_summary.filter(
      (r) => r.has_difference && selections[r.account_id],
    );
    setSaving(true);
    const outcomes = await Promise.allSettled(
      cuentasConSeleccion.map((r) =>
        debitApi.classifyReconciliation(result.period_closed.id, r.account_id, {
          difference_type: selections[r.account_id] as DifferenceType,
          notes: notes[r.account_id]?.trim() || undefined,
        }),
      ),
    );
    setSaving(false);
    const failed = outcomes.filter((o) => o.status === 'rejected').length;
    if (failed > 0) {
      alertDialog(
        'Algunas clasificaciones no se guardaron',
        `${failed} de ${cuentasConSeleccion.length} no se pudieron guardar. Puedes clasificarlas después desde el historial.`,
      );
    }
    router.dismissAll();
  }

  if (periodQ.isLoading || accountsQ.isLoading)
    return <LoadingSpinner message="Cargando periodo…" />;
  if (periodQ.isError || !periodQ.data)
    return (
      <ErrorView
        message="No se pudo cargar el periodo"
        onRetry={() => periodQ.refetch()}
      />
    );

  const period = periodQ.data;
  const allFilled = accounts.every((a) => {
    const v = reported[a.id];
    return v !== undefined && v !== '' && !Number.isNaN(Number(v));
  });

  return (
    <ScrollView className="flex-1 bg-surface dark:bg-gray-900" contentContainerClassName="p-4">
      <Text className="mb-1 text-center text-sm text-gray-500 dark:text-gray-400">
        Paso {step} de 3
      </Text>
      <Text className="mb-4 text-center text-base font-semibold text-gray-900 dark:text-gray-100">
        Periodo: {formatMonthYear(period.period_month, period.period_year)}
      </Text>

      {/* ── Paso 1: saldos reales ── */}
      {step === 1 ? (
        <>
          <View className="mb-4 rounded-lg bg-blue-50 px-3 py-2 dark:bg-blue-950">
            <Text className="text-sm text-accent">
              Ingresa el saldo real de cada cuenta según tu banco o cartera. El
              sistema calculará diferencias.
            </Text>
          </View>
          {accounts.map((a) => (
            <AppCard key={a.id} className="mb-3">
              <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                {a.name} ({a.type === 'investment' ? '📈 Ahorro con rendimiento' : '💵 Efectivo'})
              </Text>
              <Text className="mb-2 mt-1 text-sm text-gray-500 dark:text-gray-400">
                Calculado: {formatCurrency(a.current_balance)}
              </Text>
              <AppInput
                placeholder="Saldo real"
                keyboardType="decimal-pad"
                value={reported[a.id] ?? ''}
                onChangeText={(t) =>
                  setReported((prev) => ({ ...prev, [a.id]: t }))
                }
              />
            </AppCard>
          ))}
          <TouchableOpacity
            className={`mt-2 rounded-lg py-3 ${allFilled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-700'}`}
            disabled={!allFilled}
            onPress={() => setStep(2)}
          >
            <Text className="text-center font-semibold text-on-primary">
              Ver diferencias →
            </Text>
          </TouchableOpacity>
        </>
      ) : null}

      {/* ── Paso 2: confirmar ── */}
      {step === 2 ? (
        <>
          {accounts.map((a) => {
            const calc = Number(a.current_balance);
            const rep = Number(reported[a.id] ?? a.current_balance);
            const diff = Math.round((rep - calc) * 100) / 100;
            return (
              <AppCard key={a.id} className="mb-3">
                <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  {a.name}
                </Text>
                <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Calculado: {formatCurrency(calc)} · Real: {formatCurrency(rep)}
                </Text>
                {diff === 0 ? (
                  <Text className="mt-1 text-sm text-success">
                    Sin diferencia ✓
                  </Text>
                ) : (
                  <Text className="mt-1 text-sm text-danger">
                    Diferencia: {formatCurrency(diff)}
                  </Text>
                )}
              </AppCard>
            );
          })}

          <TouchableOpacity
            className="mt-2 rounded-lg bg-primary py-3"
            disabled={closeMutation.isPending}
            onPress={() => closeMutation.mutate()}
          >
            {closeMutation.isPending ? (
              <ActivityIndicator className="text-on-primary" />
            ) : (
              <Text className="text-center font-semibold text-on-primary">
                Cerrar periodo y comenzar el siguiente
              </Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity className="mt-2 py-2" onPress={() => setStep(1)}>
            <Text className="text-center text-gray-500 dark:text-gray-400">
              ← Volver
            </Text>
          </TouchableOpacity>
        </>
      ) : null}

      {/* ── Paso 3: clasificar ── */}
      {step === 3 && result ? (
        <>
          <Text className="mb-1 text-center text-base font-semibold text-success">
            ✅ Periodo{' '}
            {formatMonthYear(
              result.period_closed.period_month,
              result.period_closed.period_year,
            )}{' '}
            cerrado.
          </Text>
          <Text className="mb-4 text-center text-sm text-gray-500 dark:text-gray-400">
            Nuevo periodo:{' '}
            {formatMonthYear(
              result.next_period.period_month,
              result.next_period.period_year,
            )}{' '}
            iniciado.
          </Text>

          {result.reconciliation_summary.filter((r) => r.has_difference).length ===
          0 ? (
            <>
              <AppCard className="mb-4">
                <Text className="text-center text-success">
                  ✅ Todos los saldos cuadran correctamente.
                </Text>
              </AppCard>
              <TouchableOpacity
                className="mt-2 rounded-lg bg-primary py-3"
                onPress={() => router.dismissAll()}
              >
                <Text className="text-center font-semibold text-on-primary">
                  Ir a cuentas
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              {result.reconciliation_summary
                .filter((r) => r.has_difference)
                .map((r) => (
                  <ClassifyRow
                    key={r.account_id}
                    accountName={r.account_name}
                    difference={r.difference}
                    selected={selections[r.account_id] ?? null}
                    onSelect={(v) =>
                      setSelections((prev) => ({ ...prev, [r.account_id]: v }))
                    }
                    notes={notes[r.account_id] ?? ''}
                    onNotesChange={(v) =>
                      setNotes((prev) => ({ ...prev, [r.account_id]: v }))
                    }
                  />
                ))}
              <TouchableOpacity
                className="mt-2 rounded-lg bg-primary py-3"
                disabled={saving}
                onPress={handleSaveAll}
              >
                {saving ? (
                  <ActivityIndicator className="text-on-primary" />
                ) : (
                  <Text className="text-center font-semibold text-on-primary">
                    Guardar clasificaciones y volver a cuentas
                  </Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </>
      ) : null}

      {/* Link a historial (solo en paso 1) */}
      {step === 1 ? (
        <TouchableOpacity
          className="mt-4 py-2"
          onPress={() => router.push('/debit/period/history')}
        >
          <Text className="text-center text-sm font-medium text-accent">
            Ver historial
          </Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(ClosePeriodScreen, 'El corte mensual');
