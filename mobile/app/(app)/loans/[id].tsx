import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { LOAN_KIND, loanProgress } from '@/components/loans/LoanRows';
import { formatCurrency, formatDate } from '@/lib/format';
import { labelOf } from '@/lib/labelOf';
import { useOfflineData } from '@/offline/runtime';
import { useLoanDetail } from '@/offline/useLoans';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 9-1 — detalle de un préstamo (solo lectura): saldo, avance y la tabla de
// pagos; los pagados se marcan con texto ("Pagado"), no solo con color.
export default function LoanDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loan = useLoanDetail(id ?? '');
  const { updatedAt } = useOfflineData();
  const l = loan.data;
  if (loan.loading) return <LoadingSpinner message="Cargando préstamo…" />;
  if (!l) return <ErrorView message={loan.offline ? 'Sin conexión: este préstamo no está en los datos guardados' : 'No se pudo cargar el préstamo'} onRetry={() => void loan.refetch()} />;
  const pct = loanProgress(l);
  const interestPaid = (Number(l.paid_interest) + Number(l.paid_vat)).toFixed(2);
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {loan.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void loan.refetch()} />}>
        <AppCard>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{l.lender}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {labelOf(LOAN_KIND, l.kind)} · {Number(l.annual_rate)} % anual · {l.frequency === 'monthly' ? 'mensual' : 'quincenal'}
            {l.vat_on_interest ? ' · con IVA' : ''} · {l.account.name}
          </Text>
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">Saldo pendiente</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(l.outstanding)}</Text>
          <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" accessible accessibilityLabel={`Capital pagado ${pct} %`}>
            <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </View>
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {l.current_payment ? `Cuota ${formatCurrency(l.current_payment)}` : 'Liquidado'}
            {l.next_due ? ` · próximo ${formatDate(l.next_due)}` : ''} · {l.payments_made} de {l.payments_made + l.payments_left} pagos
          </Text>
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Interés + IVA pagados {formatCurrency(interestPaid)} · capital pagado {formatCurrency(l.paid_principal)}
          </Text>
        </AppCard>
        <SectionHeader title="Tabla de pagos" />
        <AppCard>
          {l.schedule.map((r) => (
            <View
              key={r.number}
              className="flex-row items-center justify-between border-b border-gray-100 py-2 dark:border-gray-700"
              accessible
              accessibilityLabel={`Pago ${r.number}, ${formatDate(r.due_date)}, ${formatCurrency(r.payment)}, ${r.paid ? 'pagado' : 'pendiente'}`}
            >
              <View className="flex-1 pr-2">
                <Text className={`text-sm ${r.paid ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100'}`}>
                  {r.number}. {formatDate(r.due_date)}
                </Text>
                <Text className="text-xs text-gray-500 dark:text-gray-400">
                  capital {formatCurrency(r.principal)} · interés {formatCurrency(r.interest)}
                  {Number(r.vat) > 0 ? ` · IVA ${formatCurrency(r.vat)}` : ''}
                </Text>
              </View>
              <View className="items-end">
                <Text className={`text-sm font-semibold ${r.paid ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100'}`}>{formatCurrency(r.payment)}</Text>
                <Text className={`text-xs ${r.paid ? 'text-success' : 'text-gray-500 dark:text-gray-400'}`}>{r.paid ? '✓ Pagado' : 'Pendiente'}</Text>
              </View>
            </View>
          ))}
        </AppCard>
      </ScrollView>
    </View>
  );
}
