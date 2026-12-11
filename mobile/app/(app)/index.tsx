import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { summaryApi } from '@/api/endpoints/summary';
import { QUERY_KEYS } from '@/constants/config';
import { formatCurrency, formatDate, formatDaysUntil } from '@/lib/format';
import { AppCard } from '@/components/ui/AppCard';
import { AmountText } from '@/components/ui/AmountText';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import type { MonthlyGrowthStatus } from '@finanzapp/contracts';
import { homeFromBundle, homeFromSummary, prevDebtByCardFromBundle } from '@/offline/selectors';
import { useOfflineData, usePendings, useSyncStore } from '@/offline/runtime';
import { homeWithPendings } from '@/offline/pendingEffects';
import { PendingRow, WithPendings } from '@/components/offline/PendingRow';
import { SyncIndicator } from '@/components/offline/SyncIndicator';
import { AvailableOnline, OfflineBanner } from '@/components/offline/OfflineNotices';
import { useRecurringPending } from '@/offline/useRecurring';
import { useExpectedDividends } from '@/offline/useExpectedDividends';
import { useBudget } from '@/offline/useBudget';
import { usePlans } from '@/offline/usePlans';
import { useJobs } from '@/offline/useJobs';
import { useLoans, useLoansGiven } from '@/offline/useLoans';
import { loanNotes } from '@/lib/loanNotes';
import { useInvestments } from '@/offline/useInvestments';
import { InvestmentRow, liquidityNote, upcomingMaturities } from '@/components/investments/InvestmentRows';
import { useProjection } from '@/offline/useProjection';
import { FreeThisMonthCard } from '@/components/projection/FreeThisMonthCard';
import { AvailableLine, PlanRow } from '@/components/plans/PlanRows';
import { BudgetLineRow } from '@/components/budget/BudgetRows';
import { metaOf } from '@/lib/labelOf';
import { NetWorthCard } from '@/components/properties/NetWorthCard';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Seguimiento mensual (Fix P2): card comparativa mes anterior | mes actual |
// diferencia, con un punto de status junto al mes anterior.
const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
function monthNameEs(ym: string): string {
  const m = Number(ym.split('-')[1]);
  return MONTHS_ES[m - 1] ?? ym;
}
// Nombre del mes SIGUIENTE a "YYYY-MM" (diciembre → enero). Sin hardcodear.
function nextMonthNameEs(ym: string): string {
  const m = Number(ym.split('-')[1]); // 1-12
  return MONTHS_ES[m % 12] ?? ym; // m%12: 12→0 (enero), resto → m (siguiente)
}
const STATUS_META: Record<
  MonthlyGrowthStatus,
  { dot: string; label: string }
> = {
  real_growth: { dot: 'bg-success', label: 'Crecimiento real' },
  interest_masked: { dot: 'bg-warning', label: 'Rendimientos cubren gastos' },
  decline: { dot: 'bg-danger', label: 'Disminución' },
};

function StatusDot({ status }: { status: MonthlyGrowthStatus }) {
  const meta = metaOf(STATUS_META, status, { dot: 'bg-gray-400', label: 'Sin clasificar' });
  return (
    <View
      accessibilityLabel={meta.label}
      className={`ml-1 h-2 w-2 rounded-full ${meta.dot}`}
    />
  );
}

export default function DashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // Inicio no tiene header nativo (headerShown:false)
  // Fase 6-2: sin servidor, el Inicio se arma con el paquete guardado (solo lo
  // que sale exacto; el resto dice "Disponible en línea").
  const { offline, bundle, updatedAt } = useOfflineData();
  const { active, review } = usePendings();
  const recurring = useRecurringPending(); // Fase 8a-1
  const dividends = useExpectedDividends(); // Fase 10b-1: también por confirmar
  const budget = useBudget(); // Fase 8a-2
  const plans = usePlans(); // Fase 8b-1
  const loans = useLoans(); // Fase 9-1
  const jobs = useJobs(); // Fase 11-1
  const given = useLoansGiven(); // Fase 9-2
  const investments = useInvestments(); // Fase 10a-1
  const projection = useProjection(); // Fase 8b-2
  const cachedBundle = useSyncStore((s) => s.bundle); // reparto de pagos pendientes por tarjeta
  const summaryQ = useQuery({
    queryKey: QUERY_KEYS.SUMMARY,
    queryFn: summaryApi.get,
    refetchInterval: 5 * 60 * 1000,
    enabled: !offline,
  });
  const { isLoading, refetch } = summaryQ;

  const data = offline && bundle ? homeFromBundle(bundle, todayLocal()) : summaryQ.data ? homeFromSummary(summaryQ.data) : null;

  if (!data && isLoading && !offline) return <LoadingSpinner message="Cargando resumen…" />;
  if (!data)
    return (
      <ErrorView
        message={offline ? 'Sin conexión y aún no hay datos guardados en este teléfono' : 'No se pudo cargar el resumen'}
        onRetry={() => refetch()}
      />
    );

  // Fase 6-3 (decisión b): con pendientes, DEBAJO de cada valor confirmado.
  const wp = homeWithPendings(data, active, prevDebtByCardFromBundle(cachedBundle));
  const netNum = Number(data.net_position);
  const unread = data.unread_notifications ?? 0;
  const investmentAccounts = data.investment_accounts;

  return (
    <ScrollView
      className="flex-1 bg-surface dark:bg-gray-900"
      contentContainerClassName="p-4"
      contentContainerStyle={{ paddingTop: insets.top + 16 }}
    >
      {/* Header */}
      <View className="mb-4 flex-row items-center justify-between">
        <Text className="text-2xl font-bold text-accent">FinanzApp</Text>
        <View className="flex-row items-center gap-x-1">
          <SyncIndicator />
          <TouchableOpacity
            onPress={() => router.push('/notifications')}
            className="relative h-10 w-10 items-center justify-center"
          >
            <Text className="text-2xl">🔔</Text>
            {unread > 0 ? (
              <View className="absolute right-0 top-0 h-5 min-w-5 items-center justify-center rounded-full bg-danger-fill px-1">
                <Text className="text-[10px] font-bold text-white">
                  {unread}
                </Text>
              </View>
            ) : null}
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push('/settings')}
            className="h-10 w-10 items-center justify-center"
          >
            <Text className="text-2xl">⚙️</Text>
          </TouchableOpacity>
        </View>
      </View>

      {offline ? <View className="-mx-4"><OfflineBanner updatedAt={updatedAt} /></View> : null}

      {/* Liquidez neta (Fase 10b; antes posición neta): débito + ahorro con rendimiento − tarjetas */}
      <AppCard>
        <Text className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          Liquidez neta
        </Text>
        <View className="mt-1 flex-row items-center gap-x-2">
          <AmountText
            amount={data.net_position}
            size="xl"
            positive={netNum >= 0}
            negative={netNum < 0}
          />
        </View>
        <WithPendings confirmed={data.net_position} projected={wp.net_position} />
        {/* Fase 10b: lo invertido (a plazo, bolsa) va aparte, al patrimonio total. */}
        {liquidityNote(data.liquidity) ? (
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{liquidityNote(data.liquidity)}</Text>
        ) : null}
        {/* Fase 9-1/9-2: préstamos y "por cobrar" APARTE (no entran en la liquidez neta). */}
        {loanNotes(loans.data?.totals.outstanding, given.data?.totals.receivable) ? (
          <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{loanNotes(loans.data?.totals.outstanding, given.data?.totals.receivable)} (aparte)</Text>
        ) : null}
        {netNum < 0 ? (
          <Text className="mt-1 text-sm text-danger">
            ⚠️ Debes más de lo que tienes
          </Text>
        ) : (
          <Text className="mt-1 text-sm text-success">
            Situación saludable ✓
          </Text>
        )}
        <View className="mt-3 flex-row border-t border-gray-100 pt-3 dark:border-gray-700">
          <View className="flex-1">
            <Text className="text-xs text-gray-500 dark:text-gray-400">
              Débito
            </Text>
            <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {formatCurrency(data.debit_total_balance)}
            </Text>
            <WithPendings confirmed={data.debit_total_balance} projected={wp.debit_total_balance} />
          </View>
          <View className="flex-1">
            <Text className="text-xs text-gray-500 dark:text-gray-400">
              A pagar este periodo
            </Text>
            <Text className="text-base font-semibold text-danger">
              {formatCurrency(data.deuda_a_pagar)}
            </Text>
            <WithPendings confirmed={data.deuda_a_pagar} projected={wp.deuda_a_pagar} />
          </View>
        </View>
        {/* Deuda total (Fix M3): informativa, no el dato de acción inmediata. */}
        <View className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Deuda total
          </Text>
          <Text className="text-base font-semibold text-gray-600 dark:text-gray-400">
            {formatCurrency(data.deuda_total_credito)}
          </Text>
          <WithPendings confirmed={data.deuda_total_credito} projected={wp.deuda_total_credito} />
          <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Incluye cuotas pendientes y saldo actual
          </Text>
        </View>
      </AppCard>

      {/* Fase 10a-2: patrimonio total (aparte de la liquidez neta; servidores < v1.20.0 no lo mandan). */}
      {data.net_worth ? <NetWorthCard nw={data.net_worth} /> : null}

      {/* Fase 8a-1: recurrentes por confirmar (solo si hay). Fase 10b-1: + dividendos esperados. */}
      {recurring.items.length + dividends.items.length > 0 ? (
        <TouchableOpacity
          onPress={() => router.push('/recurring')}
          accessibilityRole="button"
          accessibilityLabel={`${recurring.items.length + dividends.items.length} por confirmar. Ver`}
          className="mb-4 min-h-14 flex-row items-center justify-between rounded-2xl border border-yellow-200 bg-yellow-50 px-4 py-3 dark:border-yellow-900/60 dark:bg-yellow-900/20"
        >
          <View className="mr-3 flex-1">
            <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">Por confirmar ({recurring.items.length + dividends.items.length})</Text>
            <Text className="mt-0.5 text-xs text-gray-600 dark:text-gray-300" numberOfLines={1}>
              {[...recurring.items.map((o) => o.template.description), ...dividends.items.map((o) => `Dividendo ${o.instrument.ticker}`)].slice(0, 3).join(' · ')}
            </Text>
          </View>
          <Text className="text-sm font-semibold text-accent">Ver →</Text>
        </TouchableOpacity>
      ) : null}

      {/* Fase 8a-2: presupuesto del mes (solo lectura; solo si hay límites). */}
      {budget.data?.has_limits ? (
        <TouchableOpacity
          onPress={() => router.push('/budget')}
          accessibilityRole="button"
          accessibilityLabel="Presupuesto del mes. Ver detalle"
          activeOpacity={0.8}
          className="mb-4"
        >
          <AppCard>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Presupuesto del mes</Text>
              <Text className="text-sm font-semibold text-accent">Ver →</Text>
            </View>
            {[...(budget.data.global.limit !== null ? [budget.data.global] : []), ...budget.data.categories.slice(0, 3)].map((l) => (
              <BudgetLineRow key={l.key} line={l} />
            ))}
          </AppCard>
        </TouchableOpacity>
      ) : null}

      {/* Fase 9-1: préstamos pendientes, APARTE de la liquidez neta (no se restan). */}
      {(loans.data && loans.data.items.some((l) => l.status === 'active')) || Number(given.data?.totals.receivable ?? 0) > 0 ? (
        <TouchableOpacity
          onPress={() => router.push('/loans')}
          accessibilityRole="button"
          accessibilityLabel={`${loanNotes(loans.data?.totals.outstanding, given.data?.totals.receivable) ?? 'Préstamos'}. Ver`}
          activeOpacity={0.8}
          className="mb-4"
        >
          <AppCard>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Préstamos</Text>
              <Text className="text-sm font-semibold text-accent">Ver →</Text>
            </View>
            <Text className="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(loans.data?.totals.outstanding ?? '0')} pendientes</Text>
            {Number(given.data?.totals.receivable ?? 0) > 0 ? (
              <Text className="text-sm text-gray-800 dark:text-gray-200">Por cobrar: {formatCurrency(given.data!.totals.receivable)}</Text>
            ) : null}
            <Text className="text-xs text-gray-500 dark:text-gray-400">
              No se restan de la posición neta
              {loans.data?.totals.next_due ? ` · próximo pago ${formatDate(loans.data.totals.next_due)}` : ''}
            </Text>
          </AppCard>
        </TouchableOpacity>
      ) : null}

      {/* Fase 11-1: ingresos extra (por cobrar de trabajos, aparte del de préstamos) y la venta rápida. */}
      {jobs.data ? (
        <TouchableOpacity
          onPress={() => router.push('/income')}
          accessibilityRole="button"
          accessibilityLabel={`Ingresos extra: por cobrar ${formatCurrency(jobs.data.totals.receivable)}. Ver`}
          activeOpacity={0.8}
          className="mb-4"
        >
          <AppCard>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Ingresos extra</Text>
              <Text className="text-sm font-semibold text-accent">Ver →</Text>
            </View>
            <Text className="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">Por cobrar: {formatCurrency(jobs.data.totals.receivable)}</Text>
            <Text className="text-xs text-gray-500 dark:text-gray-400">
              {jobs.data.totals.open_count} trabajos abiertos · registra cobros y ventas de servicio
            </Text>
          </AppCard>
        </TouchableOpacity>
      ) : null}

      {/* Fase 10a-1: inversiones a plazo (solo si hay activas) y sus próximos vencimientos. */}
      {investments.data && investments.data.totals.active_count > 0 ? (
        <TouchableOpacity
          onPress={() => router.push('/investments')}
          accessibilityRole="button"
          accessibilityLabel={`Inversiones a plazo: ${formatCurrency(investments.data.totals.term)}. Ver`}
          activeOpacity={0.8}
          className="mb-4"
        >
          <AppCard>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Inversiones a plazo</Text>
              <Text className="text-sm font-semibold text-accent">Ver →</Text>
            </View>
            <Text className="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(investments.data.totals.term)}</Text>
            {upcomingMaturities(investments.data.items, todayLocal())
              .slice(0, 3)
              .map((t) => (
                <InvestmentRow key={t.id} t={t} today={todayLocal()} />
              ))}
          </AppCard>
        </TouchableOpacity>
      ) : null}

      {/* Fase 8b-2: libre estimado del mes en curso (solo lectura). */}
      {projection.data?.available ? <FreeThisMonthCard p={projection.data} /> : null}

      {/* Fase 8b-1: metas y disponible sin comprometer (solo lectura). */}
      {plans.data ? (
        <TouchableOpacity
          onPress={() => router.push('/plans')}
          accessibilityRole="button"
          accessibilityLabel="Metas y disponible sin comprometer. Ver detalle"
          activeOpacity={0.8}
          className="mb-4"
        >
          <AppCard>
            <View className="mb-1 flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">Metas</Text>
              <Text className="text-sm font-semibold text-accent">Ver →</Text>
            </View>
            <AvailableLine summary={plans.data.summary} />
            {plans.data.items
              .filter((p) => p.status === 'active')
              .slice(0, 3)
              .map((p) => (
                <PlanRow key={p.id} p={p} />
              ))}
          </AppCard>
        </TouchableOpacity>
      ) : null}

      {/* Fase 6-3: registros aún no confirmados por el servidor. */}
      {active.length > 0 || review.length > 0 ? (
        <>
          <SectionHeader
            title={`Pendientes (${active.length})`}
            action={{ label: review.length > 0 ? `${review.length} por revisar →` : 'Ver todos →', onPress: () => router.push('/settings/pending') }}
          />
          {active.length > 0 ? (
            <View className="mb-2 overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
              {[...active]
                .sort((a, b) => b.date.localeCompare(a.date) || b.op.created_at.localeCompare(a.op.created_at))
                .slice(0, 5)
                .map((p) => (
                  <PendingRow key={p.op.id} p={p} router={router} />
                ))}
            </View>
          ) : null}
        </>
      ) : null}

      {/* Gastos del mes (Fix A3): informativo, color neutro. */}
      <SectionHeader title="Gastos del mes" />
      <AppCard>
        {data.gastos_debito_mes === null ? (
          <AvailableOnline />
        ) : (
          <>
            <Text className="text-xl font-semibold text-gray-900 dark:text-gray-100">
              {formatCurrency(data.gastos_debito_mes)}
            </Text>
            <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Solo gastos reales en débito
            </Text>
          </>
        )}
      </AppCard>

      {/* Seguimiento mensual (Fix P2): comparativa día 1° mes anterior vs actual. */}
      <SectionHeader title="Seguimiento mensual" />
      {data.monthly_growth === null ? (
        <AppCard className="mb-6">
          <AvailableOnline />
        </AppCard>
      ) : data.monthly_growth.previous_month ? (
        (() => {
          const prev = data.monthly_growth.previous_month;
          const variationNum = parseFloat(prev.variation);
          const diffColor =
            variationNum < 0
              ? 'text-danger'
              : variationNum > 0
                ? 'text-success'
                : 'text-gray-600 dark:text-gray-300';
          return (
            <AppCard className="mb-6">
              {/* Header: meses + Diferencia */}
              <View className="flex-row items-center">
                <View className="w-14" />
                <View className="flex-1 flex-row items-center justify-end">
                  <Text className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    {monthNameEs(prev.month)}
                  </Text>
                  <StatusDot status={prev.status} />
                </View>
                <Text className="flex-1 text-right text-xs font-semibold text-gray-700 dark:text-gray-200">
                  {nextMonthNameEs(prev.month)}
                </Text>
                <Text className="flex-1 text-right text-xs font-semibold text-gray-500 dark:text-gray-400">
                  Diferencia
                </Text>
              </View>
              {/* Fila de datos */}
              <View className="mt-2 flex-row items-center">
                <Text className="w-14 text-xs text-gray-500 dark:text-gray-400">
                  Día 1°
                </Text>
                <Text
                  className="flex-1 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatCurrency(prev.start_balance)}
                </Text>
                <Text
                  className="flex-1 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatCurrency(prev.end_balance)}
                </Text>
                <Text
                  className={`flex-1 text-right text-sm font-semibold tabular-nums ${diffColor}`}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatCurrency(prev.variation)}
                </Text>
              </View>
              {/* Fase 10b: liquidez neta al día 1 y "movido a inversiones" (a plazo y bolsa). */}
              {prev.moved_to_investments !== undefined ? (
                <Text className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                  {prev.cards_included ? 'Liquidez neta (débito − tarjetas)' : 'Saldo de débito (esas fotos no guardaron tarjetas)'}
                  {Number(prev.moved_to_investments) !== 0
                    ? ` · ${Number(prev.moved_to_investments) > 0 ? 'movido a' : 'traído de'} inversiones ${formatCurrency(Math.abs(Number(prev.moved_to_investments)))}`
                    : ''}
                </Text>
              ) : null}
              {data.monthly_growth.current_month && Number(data.monthly_growth.current_month.moved_to_investments ?? 0) !== 0 ? (
                <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Este mes: {Number(data.monthly_growth.current_month.moved_to_investments) > 0 ? 'movido a' : 'traído de'} inversiones{' '}
                  {formatCurrency(Math.abs(Number(data.monthly_growth.current_month.moved_to_investments)))}
                </Text>
              ) : null}
              {/* Fase 10a-1 (servidores v1.19.0–v1.20.0): disponible + a plazo. */}
              {prev.moved_to_investments === undefined && (Number(prev.start_term ?? 0) > 0 || Number(prev.end_term ?? 0) > 0) ? (
                <Text className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                  Disponible + a plazo · a plazo {formatCurrency(prev.start_term ?? '0')} → {formatCurrency(prev.end_term ?? '0')}
                </Text>
              ) : null}
              {prev.estimated ? (
                <Text className="mt-3 text-xs text-gray-400 dark:text-gray-500">
                  * Datos reconstruidos del historial
                </Text>
              ) : null}
            </AppCard>
          );
        })()
      ) : (
        <AppCard className="mb-6">
          <Text className="text-sm text-gray-500 dark:text-gray-400">
            Sin datos suficientes todavía
          </Text>
        </AppCard>
      )}

      {/* Próximos pagos */}
      <SectionHeader title="Próximos pagos" />
      {data.upcoming_payments.length === 0 ? (
        <AppCard>
          <Text className="text-center text-gray-500 dark:text-gray-400">
            Sin pagos próximos 🎉
          </Text>
        </AppCard>
      ) : (
        data.upcoming_payments.map((p) => {
          const color =
            p.days_until_due <= 0
              ? 'text-danger'
              : p.days_until_due <= 7
                ? 'text-warning'
                : 'text-gray-500 dark:text-gray-400';
          return (
            <AppCard key={p.card_id} className="mb-2">
              <Text className="text-base font-semibold text-gray-900 dark:text-gray-100">
                {p.card_name}
              </Text>
              <View className="mt-1 flex-row items-center gap-x-2">
                <Text className="text-base font-bold text-gray-900 dark:text-gray-100">
                  {formatCurrency(p.estimated_amount)}
                </Text>
                <Text className={`text-sm ${color}`}>
                  · {formatDaysUntil(p.days_until_due)}
                </Text>
              </View>
            </AppCard>
          );
        })
      )}

      {/* Cashback total */}
      <SectionHeader title="Cashback total" />
      <AppCard>
        <Text className="text-base text-gray-900 dark:text-gray-100">
          💳 {formatCurrency(data.total_cashback)} acumulados
        </Text>
      </AppCard>

      {/* Inversiones */}
      <SectionHeader title="Inversiones" />
      <AppCard className="mb-6">
        <Text className="text-base text-gray-900 dark:text-gray-100">
          💰 {formatCurrency(data.total_investment)} total ·{' '}
          {investmentAccounts}{' '}
          {investmentAccounts === 1 ? 'cuenta' : 'cuentas'}
        </Text>
      </AppCard>
    </ScrollView>
  );
}
