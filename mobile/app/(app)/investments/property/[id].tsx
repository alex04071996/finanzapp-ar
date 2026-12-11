import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AppCard } from '@/components/ui/AppCard';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { OfflineBanner } from '@/components/offline/OfflineNotices';
import { depositText, propertyStatusLabel, propertyTypeLabel, rentalStatusLabel, valuationSourceLabel } from '@/components/properties/PropertyRows';
import { categoryLabel } from '@/constants/categoryLabels';
import { formatCurrency, formatDate } from '@/lib/format';
import { useOfflineData } from '@/offline/runtime';
import { usePropertyDetail } from '@/offline/useProperties';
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

const RENT_STATUS: Record<string, string> = { por_confirmar: 'Por confirmar', confirmada: 'Cobrada', omitida: 'Omitida' };

// Fase 10a-2 — detalle de un inmueble (solo lectura): valor y capital, avalúos,
// crédito vinculado, contrato con su depósito, rentas, gastos ligados y
// rentabilidad de los últimos 12 meses. La renta se confirma en Recurrentes.
export default function PropertyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = usePropertyDetail(id ?? '');
  const { updatedAt } = useOfflineData();
  const d = q.data;
  if (q.loading) return <LoadingSpinner message="Cargando inmueble…" />;
  if (!d) return <ErrorView message={q.offline ? 'Sin conexión: este inmueble no está en los datos guardados' : 'No se pudo cargar el inmueble'} onRetry={() => void q.refetch()} />;
  const p = d.property;
  const c = p.active_contract ?? d.contracts[0] ?? null;
  const pr = d.profitability;
  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      {q.offline ? <OfflineBanner updatedAt={updatedAt} /> : null}
      <ScrollView contentContainerClassName="p-4 pb-12" refreshControl={<RefreshControl refreshing={false} onRefresh={() => void q.refetch()} />}>
        <AppCard>
          <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">{p.name}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {propertyTypeLabel(p.type)} · {propertyStatusLabel(p.status)}
            {p.location ? ` · ${p.location}` : ''}
          </Text>
          <Text className="mt-2 text-xs text-gray-500 dark:text-gray-400">Valor vigente (avalúo al {formatDate(p.current_value_date)})</Text>
          <Text className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(p.current_value)}</Text>
          <Line label="Saldo de préstamos vinculados" value={formatCurrency(p.loans_outstanding)} />
          <Line label="Tu capital" value={formatCurrency(p.equity)} />
          <Line label={`Compra (${formatDate(p.purchase_date)})`} value={formatCurrency(p.purchase_price)} />
          {p.status === 'sold' ? (
            <Line label={`Venta (${p.sold_at ? formatDate(p.sold_at) : '—'}) · ganancia informativa`} value={`${formatCurrency(p.sale_price ?? '0')} · ${Number(p.gain) < 0 ? '−' : '+'}${formatCurrency(Math.abs(Number(p.gain ?? 0)))}`} />
          ) : null}
        </AppCard>

        <SectionHeader title="Rentabilidad (12 meses)" />
        <AppCard>
          <Line label="Rentas cobradas" value={formatCurrency(pr.rents)} />
          <Line label="Gastos ligados" value={formatCurrency(pr.expenses)} />
          <Line label="Neto" value={formatCurrency(pr.net)} />
          <Line label="Rendimiento anual" value={pr.annual_yield === null ? '—' : `${Number(pr.annual_yield).toFixed(2)} %`} />
          <Text className="pt-2 text-xs text-gray-500 dark:text-gray-400">Sin los intereses de la hipoteca. Otro periodo: en la web.</Text>
        </AppCard>

        <SectionHeader title="Contrato y rentas" />
        <AppCard>
          {!c ? (
            <Text className="py-2 text-sm text-gray-500 dark:text-gray-400">Sin contrato de renta.</Text>
          ) : (
            <>
              <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {c.tenant} · {rentalStatusLabel(c.status)}
              </Text>
              <Text className="text-xs text-gray-500 dark:text-gray-400">
                {formatCurrency(c.amount)} el día {c.payment_day} en {c.account.name}
                {c.end_date ? ` · hasta ${formatDate(c.end_date)}` : ''}
              </Text>
              <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{depositText(c)}</Text>
              <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">Confirma la renta en Recurrentes (también sin conexión).</Text>
              {d.rents.slice(0, 6).map((r) => (
                <Line key={`${r.template_id}-${r.due_date}`} label={`${formatDate(r.due_date)} · ${RENT_STATUS[r.status] ?? r.status}`} value={r.amount ? formatCurrency(r.amount) : '—'} />
              ))}
            </>
          )}
        </AppCard>

        <SectionHeader title="Avalúos" />
        <AppCard>
          {[...d.valuations].reverse().map((v) => (
            <Line key={v.id} label={`${formatDate(v.date)} · ${valuationSourceLabel(v.source)}${v.is_initial ? ' · inicial' : ''}`} value={formatCurrency(v.value)} />
          ))}
        </AppCard>

        {d.loans.length > 0 ? (
          <>
            <SectionHeader title="Crédito vinculado" />
            <AppCard>
              {d.loans.map((l) => (
                <Line key={l.id} label={l.name} value={`Saldo ${formatCurrency(l.outstanding)}`} />
              ))}
            </AppCard>
          </>
        ) : null}

        {d.expenses.length > 0 ? (
          <>
            <SectionHeader title="Gastos ligados" />
            <AppCard>
              {d.expenses.slice(0, 10).map((e) => (
                <Line key={`${e.source}-${e.id}`} label={`${formatDate(e.date)} · ${e.description} · ${categoryLabel(e.category)}`} value={formatCurrency(e.amount)} />
              ))}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
