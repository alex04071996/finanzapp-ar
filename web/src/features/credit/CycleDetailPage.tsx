import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Block, ErrorState, LoadingRows, Skeleton } from '@/features/resumen/Block';
import { creditApi } from '@/lib/api/endpoints';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { creditCardQuery, creditCyclesQuery, cycleInstallmentsQuery } from '@/lib/queries';
import { CycleMovements } from './CycleMovements';
import { Breadcrumbs, CRUMB_LINK, ExportButton, Stat } from './shared';

// /credit/$cardId/cycles/$cycleId — un ciclo en SOLO LECTURA (Fase 3c-2).
export function CycleDetailPage({ cardId, cycleId }: { cardId: string; cycleId: string }) {
  const fmt = useFormatters();
  const card = useQuery(creditCardQuery(cardId));
  const cycles = useQuery(creditCyclesQuery(cardId));
  const inst = useQuery(cycleInstallmentsQuery(cardId, cycleId));
  const cycle = cycles.data?.items.find((c) => c.id === cycleId);
  const name = card.data?.name ?? 'Tarjeta';

  if (cycles.isPending) return <Skeleton className="h-64" />;
  if (cycles.isError) return <ErrorState error={cycles.error} onRetry={() => void cycles.refetch()} />;
  if (!cycle) return <ErrorState error={new Error('Ciclo no encontrado')} onRetry={() => void cycles.refetch()} />;
  const saldo = Number(cycle.total_charged) - Number(cycle.total_paid);
  const period = `${dmy(cycle.start_date)} – ${dmy(cycle.end_date)}`;

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="c" to="/credit" className={CRUMB_LINK}>
            Crédito
          </Link>,
          <Link key="k" to="/credit/$cardId" params={{ cardId }} className={CRUMB_LINK}>
            {name}
          </Link>,
          <Link key="y" to="/credit/$cardId/cycles" params={{ cardId }} className={CRUMB_LINK}>
            Ciclos
          </Link>,
        ]}
        current={period}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="num text-[1.875rem] font-semibold tracking-[-0.01em]">Ciclo {period}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {cycle.status === 'closed' ? 'Cerrado · solo lectura' : 'Abierto'} · Fecha límite {dmy(cycle.payment_due)}
          </p>
        </div>
        <ExportButton label="Exportar estado" run={() => creditApi.exportCycle(cardId, cycleId)} />
      </div>

      <section aria-label="Totales del ciclo" className="grid grid-cols-1 gap-4 rounded-card border border-border bg-card px-6 py-5 sm:grid-cols-3">
        <Stat label="Cargado" value={fmt.money(cycle.total_charged)} emphasis />
        <Stat label="Aplicado (pagos y cashback)" value={fmt.money(cycle.total_paid)} emphasis />
        <Stat label="Saldo" value={fmt.money(Math.max(0, saldo))} hint={saldo > 0.004 ? 'Pendiente de pago' : 'Ciclo pagado'} emphasis />
      </section>

      <div className="flex flex-wrap gap-4">
        <Block title="Compras y pagos del ciclo" className="flex-[2_1_640px]">
          <CycleMovements cycleId={cycleId} emptyText="Este ciclo no tuvo compras ni pagos registrados." />
        </Block>
        <Block title="Cuotas del periodo" className="flex-[1_1_320px]">
          {inst.isPending ? (
            <LoadingRows rows={3} label="Cargando cuotas" />
          ) : inst.isError ? (
            <ErrorState error={inst.error} onRetry={() => void inst.refetch()} />
          ) : !inst.data.exact ? (
            <div className="flex flex-col gap-1 text-sm">
              <p className="num text-lg font-semibold">{fmt.money(inst.data.total)}</p>
              <p className="text-muted-foreground">
                Total de cuotas al cierre. El detalle por plan no cuadra al centavo con el cierre (ajustes manuales
                históricos), así que no se lista.
              </p>
            </div>
          ) : inst.data.charges.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin cuotas de compras a meses en este ciclo.</p>
          ) : (
            <ul className="grid gap-3">
              {inst.data.charges.map((c) => (
                <li key={c.transaction_id} className="flex justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.description}</p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Cuota {c.number} de {c.total_installments} · compra del {dmy(c.purchase_date)}
                    </p>
                  </div>
                  <p className="num font-semibold">{fmt.money(c.installment_amount)}</p>
                </li>
              ))}
              <li className="flex justify-between gap-3 pt-1 text-sm font-semibold">
                <span>Total</span>
                <span className="num">{fmt.money(inst.data.total)}</span>
              </li>
            </ul>
          )}
        </Block>
      </div>
    </div>
  );
}
