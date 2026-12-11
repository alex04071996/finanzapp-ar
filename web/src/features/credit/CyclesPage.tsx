import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { creditApi } from '@/lib/api/endpoints';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { creditCardQuery, creditCyclesQuery } from '@/lib/queries';
import { Breadcrumbs, CRUMB_LINK, ExportButton } from './shared';

// /credit/$cardId/cycles — historial de ciclos CERRADOS (Fase 3c-2).
export function CyclesPage({ cardId }: { cardId: string }) {
  const fmt = useFormatters();
  const card = useQuery(creditCardQuery(cardId));
  const q = useQuery(creditCyclesQuery(cardId));
  const closed = (q.data?.items ?? []).filter((c) => c.status === 'closed');
  const name = card.data?.name ?? 'Tarjeta';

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
        ]}
        current="Ciclos"
      />
      <h1 className="text-[1.875rem] font-semibold tracking-[-0.01em]">Ciclos cerrados de {name}</h1>
      <Block title="Historial">
        {q.isPending ? (
          <LoadingRows rows={6} label="Cargando ciclos" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : closed.length === 0 ? (
          <EmptyState>Aún no hay ciclos cerrados.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <caption className="sr-only">Ciclos cerrados de {name}, del más reciente al más antiguo</caption>
              <thead>
                <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground uppercase">
                  <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">Periodo</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">Fecha límite</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 text-right font-semibold">Cargado</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 text-right font-semibold">Pagado</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 text-right font-semibold">Saldo</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 font-semibold">Estado</th>
                  <th scope="col" className="px-2 pt-2 pb-2.5 text-right font-semibold">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {closed.map((c) => {
                  const saldo = Number(c.total_charged) - Number(c.total_paid);
                  return (
                    <tr key={c.id} className="border-t border-border">
                      <th scope="row" className="px-2 py-2.5 text-left font-medium">
                        <Link
                          to="/credit/$cardId/cycles/$cycleId"
                          params={{ cardId, cycleId: c.id }}
                          className="num inline-flex min-h-6 items-center text-foreground hover:underline"
                        >
                          {dmy(c.start_date)} – {dmy(c.end_date)}
                        </Link>
                      </th>
                      <td className="num px-2 py-2.5 text-muted-foreground">{dmy(c.payment_due)}</td>
                      <td className="num px-2 py-2.5 text-right">{fmt.money(c.total_charged)}</td>
                      <td className="num px-2 py-2.5 text-right">{fmt.money(c.total_paid)}</td>
                      <td className="num px-2 py-2.5 text-right font-semibold">{fmt.money(Math.max(0, saldo))}</td>
                      <td className="px-2 py-2.5">
                        <span
                          className={cn(
                            'inline-block rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
                            saldo > 0.004 ? 'bg-destructive/10 text-negative' : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {saldo > 0.004 ? 'Con saldo' : 'Pagado'}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        <ExportButton
                          label="Exportar"
                          variant="ghost"
                          size="sm"
                          run={() => creditApi.exportCycle(cardId, c.id)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Block>
    </div>
  );
}
