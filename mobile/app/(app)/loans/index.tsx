import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { LoanRow } from '@/components/loans/LoanRows';
import { formatCurrency, formatDate } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { useLoans, useLoansGiven } from '@/offline/useLoans';
import { GivenRow } from '@/components/loans/LoanRows';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 9-1 — préstamos recibidos, SOLO lectura (se registran y gestionan en la
// web; los pagos se confirman en "Por confirmar"). Sin conexión, los del paquete.
export default function LoansScreen() {
  const router = useRouter();
  const loans = useLoans();
  const given = useLoansGiven(); // Fase 9-2
  const { updatedAt } = useOfflineData();
  const data = loans.data;
  if (loans.loading) return <LoadingSpinner message="Cargando préstamos…" />;
  if (!data) {
    return (
      <ErrorView
        message={loans.unavailable ? 'Sin conexión: los préstamos aún no están en los datos guardados' : 'No se pudieron cargar los préstamos'}
        onRetry={() => void loans.refetch()}
      />
    );
  }
  const active = data.items.filter((l) => l.status === 'active');
  const closed = data.items.filter((l) => l.status !== 'active');
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {loans.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void loans.refetch()} />}>
        <Text className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Solo lectura: los préstamos se registran en la web. Los pagos se confirman en "Por confirmar". No entran en tu posición neta.
        </Text>
        <AppCard>
          <Text className="text-xs text-gray-500 dark:text-gray-400">Saldo pendiente</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(data.totals.outstanding)}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Pagos de este mes {formatCurrency(data.totals.payment_this_month)}
            {data.totals.next_due ? ` · próximo ${formatDate(data.totals.next_due)}` : ''}
          </Text>
        </AppCard>
        <SectionHeader title={`Activos (${active.length})`} />
        <AppCard>
          {active.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin préstamos activos.</Text>
          ) : (
            active.map((l) => (
              <TouchableOpacity
                key={l.id}
                onPress={() => router.push({ pathname: '/loans/[id]', params: { id: l.id } })}
                accessibilityRole="button"
                accessibilityHint="Abre la tabla de pagos"
                className="min-h-11"
              >
                <LoanRow l={l} />
              </TouchableOpacity>
            ))
          )}
        </AppCard>
        {/* Fase 9-2: otorgados (lo que prestaste). */}
        {given.data ? (
          <>
            <SectionHeader title={`Otorgados · por cobrar ${formatCurrency(given.data.totals.receivable)}`} />
            <AppCard>
              {given.data.items.length === 0 ? (
                <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">No has registrado préstamos a otras personas.</Text>
              ) : (
                given.data.items.map((g) => (
                  <TouchableOpacity
                    key={g.id}
                    onPress={() => router.push({ pathname: '/loans/given/[id]', params: { id: g.id } })}
                    accessibilityRole="button"
                    accessibilityHint="Abre los cobros"
                    className="min-h-11"
                  >
                    <GivenRow g={g} />
                  </TouchableOpacity>
                ))
              )}
            </AppCard>
          </>
        ) : given.unavailable ? (
          <Text className="mt-4 text-xs text-gray-500 dark:text-gray-400">Los préstamos otorgados aún no están en los datos guardados.</Text>
        ) : null}
        {closed.length > 0 ? (
          <>
            <SectionHeader title={`Liquidados (${closed.length})`} />
            <AppCard>
              {closed.map((l) => (
                <TouchableOpacity
                  key={l.id}
                  onPress={() => router.push({ pathname: '/loans/[id]', params: { id: l.id } })}
                  accessibilityRole="button"
                  className="min-h-11 flex-row items-center justify-between py-1.5"
                >
                  <Text className="flex-1 pr-2 text-sm text-gray-800 dark:text-gray-200" numberOfLines={1}>
                    ✓ {l.lender} · liquidado
                  </Text>
                  <Text className="text-sm text-gray-800 dark:text-gray-200">{formatCurrency(l.principal)}</Text>
                </TouchableOpacity>
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
