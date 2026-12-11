import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { maturityText, phoneToday, resultText, termProgress, termStatusLabel, termTypeLabel } from '@/components/investments/InvestmentRows';
import { formatCurrency, formatDate } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { useInvestmentDetail } from '@/offline/useInvestments';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700">
      <Text className="flex-1 pr-3 text-sm text-gray-600 dark:text-gray-300">{label}</Text>
      <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{value}</Text>
    </View>
  );
}

// Fase 10a-1 — detalle de una inversión a plazo (solo lectura): términos, devengado e
// ISR ESTIMADOS por ejercicio y, si ya se cerró, lo realmente recibido.
export default function InvestmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const inv = useInvestmentDetail(id ?? '');
  const { updatedAt } = useOfflineData();
  const t = inv.data;
  if (inv.loading) return <LoadingSpinner message="Cargando inversión…" />;
  if (!t) return <ErrorView message={inv.offline ? 'Sin conexión: esta inversión no está en los datos guardados' : 'No se pudo cargar la inversión'} onRetry={() => void inv.refetch()} />;
  const m = maturityText(t, phoneToday());
  const pct = termProgress(t);
  const e = t.estimate;
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {inv.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void inv.refetch()} />}>
        <AppCard>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {t.institution}
            {t.name ? ` · ${t.name}` : ''}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {termTypeLabel(t.type)} · {termStatusLabel(t.status)} · desde {t.source_account.name}
          </Text>
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t.type === 'DESCUENTO' ? 'Precio pagado' : 'Monto invertido'}</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(t.amount)}</Text>
          {t.status === 'active' ? (
            <>
              <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" accessible accessibilityLabel={`Plazo transcurrido ${pct} %`}>
                <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
              </View>
              <Text className={`mt-1 text-xs ${m.overdue ? 'font-semibold text-yellow-800 dark:text-yellow-300' : 'text-gray-500 dark:text-gray-400'}`}>{m.text}</Text>
            </>
          ) : (
            <Text className="mt-1 text-sm text-gray-900 dark:text-gray-100">
              Recibido {formatCurrency(t.received_amount ?? '0')} el {t.closed_at ? formatDate(t.closed_at) : '—'} · {resultText(t)}
            </Text>
          )}
        </AppCard>
        <SectionHeader title="Términos" />
        <AppCard>
          {t.type === 'DESCUENTO' ? <Line label="Títulos × valor nominal" value={`${t.titles ?? 0} × ${formatCurrency(t.face_value ?? '0')}`} /> : null}
          <Line label="Tasa anual" value={`${Number(t.annual_rate).toFixed(2)} % (base ${t.day_basis})`} />
          <Line label="Inicio" value={formatDate(t.start_date)} />
          <Line label="Vencimiento" value={formatDate(t.maturity_date)} />
          {t.note ? <Text className="pt-2 text-xs text-gray-500 dark:text-gray-400">{t.note}</Text> : null}
        </AppCard>
        <SectionHeader title={t.status === 'active' ? 'Estimado' : 'Estimado original'} />
        <AppCard>
          {t.status === 'active' ? <Line label={`Devengado neto a hoy (${e.days_elapsed} de ${e.days_total} días)`} value={formatCurrency(e.accrued_net)} /> : null}
          <Line label={`Interés bruto (${e.days_total} días)`} value={formatCurrency(e.gross_interest)} />
          {e.isr_segments.map((s) => (
            <Line key={s.year} label={`ISR ${s.year}: ${s.days} días al ${Number(s.rate).toFixed(2)} %${s.assumed ? ' (supuesta)' : ''}`} value={`−${formatCurrency(s.amount)}`} />
          ))}
          <Line label="Neto esperado" value={formatCurrency(e.net_interest)} />
          <Text className="pt-2 text-xs text-gray-500 dark:text-gray-400">
            Estimado: el ISR se calcula sobre el capital con la tasa de cada ejercicio. Al vencer, se registra en la web lo que realmente llegó.
          </Text>
        </AppCard>
      </ScrollView>
    </View>
  );
}
