import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { formatCurrency, formatDate } from '@/lib/format';
import { coveredPct, kindOrigin } from '@/lib/jobMath';
import { useOfflineData } from '@/offline/runtime';
import { useJobs, useJobsWithPending } from '@/offline/useJobs';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — ingresos extra en el móvil: por cobrar, trabajos abiertos (registrar
// cobro) y la venta rápida (Fase 11-2: servicio o artículo, con origen); cobrados y cancelados en lista corta. Trabajos y
// clientes se gestionan en la web.
// ─────────────────────────────────────────────────────────────────────────

export default function IncomeScreen() {
  const router = useRouter();
  const jobs = useJobs();
  const withPending = useJobsWithPending();
  const { updatedAt } = useOfflineData();
  if (jobs.loading) return <LoadingSpinner message="Cargando ingresos extra…" />;
  if (!jobs.data) {
    return <ErrorView message={jobs.unavailable ? 'Sin conexión: aún no hay ingresos extra guardados en este teléfono' : 'No se pudieron cargar los ingresos extra'} onRetry={() => void jobs.refetch()} />;
  }
  const open = jobs.data.items.filter((j) => j.status === 'open');
  const closed = jobs.data.items.filter((j) => j.status !== 'open').slice(0, 10);
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {jobs.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void jobs.refetch()} />}>
        <AppCard>
          <Text className="text-xs text-gray-500 dark:text-gray-400">Por cobrar de trabajos</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(jobs.data.totals.receivable)}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {jobs.data.totals.open_count} abiertos{jobs.data.totals.overdue_count ? ` · ${jobs.data.totals.overdue_count} cobros vencidos` : ''} · suma al patrimonio total
          </Text>
        </AppCard>
        <TouchableOpacity
          onPress={() => router.push('/income/sale')}
          accessibilityRole="button"
          className="mt-3 min-h-11 justify-center rounded-lg bg-primary py-3"
        >
          <Text className="text-center text-base font-semibold text-on-primary">Venta rápida</Text>
        </TouchableOpacity>

        <SectionHeader title={`Abiertos (${open.length})`} />
        <AppCard>
          {open.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin trabajos ni ventas por cobrar. Regístralos en la web, o usa “Venta rápida” si ya te pagaron.</Text>
          ) : (
            open.map((j) => (
              <View key={j.id} className="border-b border-gray-100 py-3 dark:border-gray-700">
                <TouchableOpacity onPress={() => router.push({ pathname: '/income/[id]', params: { id: j.id } })} accessibilityRole="link" accessibilityLabel={`${j.description}. Ver detalle`}>
                  <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{j.description}</Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400">
                    {kindOrigin(j)} · {j.client ? `${j.client.name} · ` : ''}por cobrar {formatCurrency(j.receivable)} de {formatCurrency(j.agreed_amount)}
                  </Text>
                  <View className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" accessible accessibilityLabel={`Cobrado ${coveredPct(j)} %`}>
                    <View className="h-full bg-primary" style={{ width: `${coveredPct(j)}%` }} />
                  </View>
                  {j.next_expected ? (
                    <Text className={`mt-1 text-xs ${j.next_expected.overdue ? 'text-warning' : 'text-gray-500 dark:text-gray-400'}`}>
                      {j.next_expected.overdue ? 'Vencido' : 'Próximo cobro'}: {formatDate(j.next_expected.due_date)} · {formatCurrency(j.next_expected.remaining)}
                    </Text>
                  ) : null}
                  {withPending.has(j.id) ? <Text className="mt-1 text-xs text-warning">Con un cobro pendiente de enviar</Text> : null}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => router.push({ pathname: '/income/pay', params: { job: j.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Registrar cobro de ${j.description}`}
                  className="mt-2 min-h-11 justify-center self-start rounded-lg border border-primary px-4"
                >
                  <Text className="text-sm font-semibold text-accent">Registrar cobro</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </AppCard>

        {closed.length > 0 ? (
          <>
            <SectionHeader title="Cobrados y cancelados recientes" />
            <AppCard>
              {closed.map((j) => (
                <TouchableOpacity
                  key={j.id}
                  onPress={() => router.push({ pathname: '/income/[id]', params: { id: j.id } })}
                  accessibilityRole="link"
                  className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700"
                >
                  <View className="flex-1">
                    <Text className="text-sm text-gray-900 dark:text-gray-100">{j.description}</Text>
                    <Text className="text-xs text-gray-500 dark:text-gray-400">{kindOrigin(j)}</Text>
                  </View>
                  <Text className="text-sm text-gray-500 dark:text-gray-400">
                    {j.status === 'collected' ? 'Cobrado' : 'Cancelado'} · {formatCurrency(j.income)}
                  </Text>
                </TouchableOpacity>
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
