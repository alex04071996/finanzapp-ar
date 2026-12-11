import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsDesktop } from '@/hooks/use-media-query';
import { capitalize, monthName, previousMonth } from '@/lib/format';
import { summaryQuery } from '@/lib/queries';
import { AlertsPanel } from './AlertsPanel';
import { Block, Skeleton } from './Block';
import { KpiCards } from './KpiCards';
import { MonthlyTracking } from './MonthlyTracking';
import { NetWorthBlock } from './NetWorthBlock';
import { RecentActivity, RecentActivityCompact } from './RecentActivity';
import { UpcomingPayments } from './UpcomingPayments';
import { PendingOccurrences } from '@/features/recurring/PendingOccurrences';
import { BudgetSummary } from '@/features/budget/BudgetSummary';
import { PlansSummaryBlock } from '@/features/plans/PlansSummaryBlock';

// Fase 3d: Recharts (~120 KB gzip) se descarga aparte, después de los
// indicadores; mientras tanto el bloque muestra su esqueleto.
const AccountsChart = lazy(() => import('./AccountsChart').then((m) => ({ default: m.AccountsChart })));

function ChartFallback() {
  return (
    <Block title="Saldo de cuentas" className="flex-[2_1_560px]">
      <div role="status" aria-label="Cargando gráfica">
        <Skeleton className="h-72" />
      </div>
    </Block>
  );
}

const timeFmt = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });

function Header() {
  const q = useQuery(summaryQuery());
  const month = q.data?.snapshot_date.slice(0, 7);
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-2.5">
        <h1 className="text-[1.875rem] font-semibold tracking-[-0.01em] text-foreground">Resumen</h1>
        {month && (
          <p className="text-muted-foreground">
            {/* Etiqueta del mes en curso, no un control (Fase 3c-1: sin selector de mes en
                el Resumen; los meses pasados se revisan en Movimientos y con los rangos
                de la gráfica). */}
            Mes en curso: <span className="font-medium text-foreground">{capitalize(monthName(month))} {month.slice(0, 4)}</span>
            {' · '}comparado con {monthName(previousMonth(month))}
          </p>
        )}
      </div>
      {q.dataUpdatedAt > 0 && (
        <span className="text-[0.8125rem] text-muted-foreground">
          Actualizado hoy, {timeFmt.format(new Date(q.dataUpdatedAt))}
        </span>
      )}
    </div>
  );
}

// Dashboard "Resumen" (docs/design/dashboard-resumen.dc.html).
export function ResumenPage() {
  const desktop = useIsDesktop();
  if (!desktop) {
    // < 768 px: indicadores + últimos movimientos.
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-foreground">Resumen</h1>
        <KpiCards />
        <RecentActivityCompact />
      </div>
    );
  }
  return (
    <>
      <Header />
      <KpiCards />
      <div className="flex flex-wrap items-stretch gap-4">
        <Suspense fallback={<ChartFallback />}>
          <AccountsChart />
        </Suspense>
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-4">
          <MonthlyTracking />
          {/* Fase 10a-2: patrimonio total (aparte de la posición neta), con desglose y evolución. */}
          <NetWorthBlock />
          <UpcomingPayments />
          {/* Fase 8a-2: presupuesto del mes (global + 3 categorías más cercanas al límite). */}
          <BudgetSummary />
          {/* Fase 8b-1: saldo de débito − apartado en metas activas. */}
          <PlansSummaryBlock />
          {/* Fase 8a-1: solo aparece si hay recurrentes por confirmar (5 más antiguos). */}
          <PendingOccurrences compact limit={5} />
        </div>
      </div>
      <div className="flex flex-wrap items-stretch gap-4">
        <RecentActivity />
        <AlertsPanel />
      </div>
    </>
  );
}
