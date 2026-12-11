import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { categoryLabel, JOB_STATUS_LABELS } from '@/constants/categoryLabels';
import { labelOf } from '@/lib/labelOf';
import { formatCurrency, formatDate } from '@/lib/format';
import { kindOrigin } from '@/lib/jobMath';
import { useOfflineData } from '@/offline/runtime';
import { useJobDetail } from '@/offline/useJobs';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 11-1 — detalle de un trabajo (solo lectura): cifras, cobros esperados, cobros
// con su desglose y costos ligados. Registrar cobro abre el formulario (también sin
// conexión); corregir o cancelar se hace en la web. Fase 11-2: tipo y origen.

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className="flex-row justify-between py-1">
      <Text className="text-sm text-gray-600 dark:text-gray-300">{label}</Text>
      <Text className={`text-sm ${strong ? 'font-bold' : 'font-semibold'} text-gray-900 dark:text-gray-100`}>{value}</Text>
    </View>
  );
}

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const job = useJobDetail(id ?? '');
  const { updatedAt } = useOfflineData();
  const j = job.data;
  if (job.loading) return <LoadingSpinner message="Cargando trabajo…" />;
  if (!j) return <ErrorView message={job.offline ? 'Sin conexión: este trabajo no está en los datos guardados' : 'No se pudo cargar el trabajo'} onRetry={() => void job.refetch()} />;
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {job.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void job.refetch()} />}>
        <AppCard>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{j.description}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {labelOf(JOB_STATUS_LABELS, j.status)} · {kindOrigin(j)} · {j.client ? `${j.client.name} · ` : ''}
            {categoryLabel(j.income_category)}
            {j.invoiced ? ' · con factura' : ''} · {formatDate(j.date)}
          </Text>
          <View className="mt-2">
            <Line label="Acordado" value={formatCurrency(j.agreed_amount)} />
            <Line label={j.status === 'cancelled' ? 'No recuperado' : 'Por cobrar'} value={formatCurrency(j.status === 'cancelled' ? (j.written_off ?? '0') : j.receivable)} strong />
            <Line label="Ingreso" value={formatCurrency(j.income)} />
            <Line label="Costos ligados" value={formatCurrency(j.costs)} />
            <Line label="Ganancia neta" value={formatCurrency(j.net_profit)} strong />
            {j.invoiced ? <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">IVA neto por pagar (dato): {formatCurrency(j.vat_payable)}</Text> : null}
          </View>
        </AppCard>
        {j.status === 'open' ? (
          <TouchableOpacity
            onPress={() => router.push({ pathname: '/income/pay', params: { job: j.id } })}
            accessibilityRole="button"
            className="mt-3 min-h-11 justify-center rounded-lg bg-primary py-3"
          >
            <Text className="text-center text-base font-semibold text-on-primary">Registrar cobro</Text>
          </TouchableOpacity>
        ) : null}

        <SectionHeader title="Cobros esperados" />
        <AppCard>
          {j.expected_payments.map((e) => (
            <View key={e.id} className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700">
              <Text className="text-sm text-gray-900 dark:text-gray-100">
                {formatDate(e.due_date)} · {formatCurrency(e.amount)}
              </Text>
              <Text className={`text-sm ${e.overdue ? 'text-warning' : 'text-gray-500 dark:text-gray-400'}`}>
                {Number(e.remaining) === 0 ? 'Cubierto' : `${e.overdue ? 'Vencido · ' : ''}${formatCurrency(e.remaining)}`}
              </Text>
            </View>
          ))}
        </AppCard>

        <SectionHeader title={`Cobros (${j.payments.length})`} />
        <AppCard>
          {j.payments.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin cobros todavía.</Text>
          ) : (
            j.payments.map((p) => (
              <View key={p.id} className="border-b border-gray-100 py-2 dark:border-gray-700">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm text-gray-900 dark:text-gray-100">
                    {formatDate(p.date)} · {p.account.name}
                  </Text>
                  <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(p.net_amount)}</Text>
                </View>
                {p.breakdown ? (
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    Subtotal {formatCurrency(p.breakdown.subtotal)} + IVA {formatCurrency(p.breakdown.vat)} − ret. {formatCurrency(Number(p.breakdown.isr_withheld) + Number(p.breakdown.vat_withheld))} · ingreso {formatCurrency(p.income)}
                  </Text>
                ) : null}
              </View>
            ))
          )}
        </AppCard>

        <SectionHeader title={`Costos ligados (${j.cost_items.length})`} />
        <AppCard>
          {j.cost_items.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin costos ligados (se ligan desde la web al registrar el gasto).</Text>
          ) : (
            j.cost_items.map((c) => (
              <View key={`${c.source}-${c.id}`} className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700">
                <Text className="flex-1 text-sm text-gray-900 dark:text-gray-100">
                  {c.description} · {formatDate(c.date)}
                </Text>
                <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(c.amount)}</Text>
              </View>
            ))
          )}
        </AppCard>
      </ScrollView>
    </View>
  );
}
