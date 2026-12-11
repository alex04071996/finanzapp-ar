import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { InvestmentRow, phoneToday } from '@/components/investments/InvestmentRows';
import { formatCurrency } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { useInvestments } from '@/offline/useInvestments';
import { useProperties } from '@/offline/useProperties';
import { PropertyRow } from '@/components/properties/PropertyRows';
import { useBrokers } from '@/offline/useBrokers';
import { BrokerRow, PositionRow } from '@/components/brokers/BrokerRows';
import { formatDate } from '@/lib/format';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

// Fase 10a-1 — inversiones a plazo, SOLO lectura (se registran, vencen y reinvierten
// en la web). Sin conexión, las del paquete (estimados del momento en que se guardó).
export default function InvestmentsScreen() {
  const router = useRouter();
  const inv = useInvestments();
  const props = useProperties(); // Fase 10a-2
  const brokers = useBrokers(); // Fase 10b
  const { updatedAt } = useOfflineData();
  const data = inv.data;
  if (inv.loading) return <LoadingSpinner message="Cargando inversiones…" />;
  if (!data) {
    return (
      <ErrorView
        message={inv.unavailable ? 'Sin conexión: las inversiones aún no están en los datos guardados' : 'No se pudieron cargar las inversiones'}
        onRetry={() => void inv.refetch()}
      />
    );
  }
  const today = phoneToday();
  const active = data.items.filter((i) => i.status === 'active');
  const closed = data.items.filter((i) => i.status !== 'active');
  const open = (id: string) => router.push({ pathname: '/investments/[id]', params: { id } });
  const openProperty = (id: string) => router.push({ pathname: '/investments/property/[id]', params: { id } });
  const properties = props.data?.items ?? [];
  const brokerItems = (brokers.data?.items ?? []).filter((b) => !b.archived);
  const openPositions = (brokers.data?.positions ?? []).filter((p) => Number(p.titles) > 0);
  const brokerName = new Map(brokerItems.map((b) => [b.id, b.name]));
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {inv.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void (inv.refetch(), brokers.refetch())} />}>
        <Text className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Solo lectura: las inversiones se registran en la web. Lo invertido (a plazo, bolsa e inmuebles) va a tu patrimonio total, no a tu liquidez neta.
        </Text>
        <AppCard>
          <Text className="text-xs text-gray-500 dark:text-gray-400">Invertido a plazo</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(data.totals.term)}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Devengado neto {formatCurrency(data.totals.accrued_net_estimate)} (estimado) · {data.totals.active_count} activas
          </Text>
        </AppCard>
        <SectionHeader title={`Activas (${active.length})`} />
        <AppCard>
          {active.length === 0 ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin inversiones a plazo.</Text>
          ) : (
            active.map((t) => (
              <TouchableOpacity key={t.id} onPress={() => open(t.id)} accessibilityRole="button" accessibilityHint="Abre el detalle" className="min-h-12">
                <InvestmentRow t={t} today={today} />
              </TouchableOpacity>
            ))
          )}
        </AppCard>
        {closed.length > 0 ? (
          <>
            <SectionHeader title={`Históricas (${closed.length})`} />
            <AppCard>
              {closed.map((t) => (
                <TouchableOpacity key={t.id} onPress={() => open(t.id)} accessibilityRole="button" accessibilityHint="Abre el detalle" className="min-h-12">
                  <InvestmentRow t={t} today={today} />
                </TouchableOpacity>
              ))}
            </AppCard>
          </>
        ) : null}
        {/* Fase 10b: bolsa (solo lectura; efectivo y acciones a valor de mercado entran al patrimonio total). */}
        {brokerItems.length > 0 ? (
          <>
            <SectionHeader title={`Bolsa (${brokerItems.length})`} />
            <AppCard>
              <Text className="text-xs text-gray-500 dark:text-gray-400">
                Total {formatCurrency(brokers.data!.totals.total)} · efectivo {formatCurrency(brokers.data!.totals.cash)}
                {brokers.data!.totals.oldest_price_date ? ` · precios al ${formatDate(brokers.data!.totals.oldest_price_date)}` : ''}
                {brokers.data!.totals.unpriced_count > 0 ? ` · ${brokers.data!.totals.unpriced_count} sin precio (al costo)` : ''}
              </Text>
              {brokerItems.map((b) => (
                <BrokerRow key={b.id} b={b} />
              ))}
            </AppCard>
            {openPositions.length > 0 ? (
              <>
                <SectionHeader title={`Posiciones (${openPositions.length})`} />
                <AppCard>
                  {openPositions.map((p) => (
                    <PositionRow key={`${p.broker_id}-${p.instrument.id}`} p={p} brokerName={brokerItems.length > 1 ? brokerName.get(p.broker_id) : undefined} />
                  ))}
                </AppCard>
              </>
            ) : null}
          </>
        ) : null}
        {/* Fase 10a-2: inmuebles (solo lectura; su valor entra al patrimonio total, no a la liquidez neta). */}
        {properties.length > 0 ? (
          <>
            <SectionHeader title={`Inmuebles (${props.data!.totals.active_count})`} />
            <AppCard>
              <Text className="text-xs text-gray-500 dark:text-gray-400">
                Valor {formatCurrency(props.data!.totals.value)} · capital {formatCurrency(props.data!.totals.equity)}
              </Text>
              {properties.map((p) => (
                <TouchableOpacity key={p.id} onPress={() => openProperty(p.id)} accessibilityRole="button" accessibilityHint="Abre el detalle" className="min-h-12">
                  <PropertyRow p={p} />
                </TouchableOpacity>
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
