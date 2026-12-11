import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { plansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation, planDetailQuery } from '@/lib/queries';
import { EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { kindLabel, statusLabel, suggestionText } from './logic';
import { CreditSimulator } from '@/features/loans/CreditSimulator';

// Fase 8b-1 — detalle de una meta: avance, aportación sugerida, comparativa
// contado vs meses sin intereses y el historial de aportaciones (deshacer las
// manuales).
export function PlanDetailSheet({ planId, onOpenChange }: { planId: string | null; onOpenChange: (o: boolean) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const q = useQuery({ ...planDetailQuery(planId ?? ''), enabled: planId !== null });
  const p = q.data;
  const undo = useMutation({
    mutationFn: (cid: string) => plansApi.removeContribution(planId!, cid),
    onSuccess: async () => afterOperation(qc),
  });
  return (
    <Sheet open={planId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{p?.name ?? 'Meta'}</SheetTitle>
          <SheetDescription>{p ? `${kindLabel(p.kind)} · ${statusLabel(p.status)}` : 'Cargando…'}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-5 px-4 pb-6">
          {q.isPending ? (
            <LoadingRows rows={4} label="Cargando meta" />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : p ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Objetivo</dt>
                <dd className="num text-right font-medium">{fmt.money(p.target_amount)}</dd>
                <dt className="text-muted-foreground">Apartado</dt>
                <dd className="num text-right font-medium">
                  {fmt.money(p.saved)} ({p.pct} %)
                </dd>
                <dt className="text-muted-foreground">Faltante</dt>
                <dd className="num text-right font-medium">{fmt.money(p.remaining)}</dd>
                <dt className="text-muted-foreground">Fecha deseada</dt>
                <dd className="num text-right font-medium">{p.target_date ? dmy(p.target_date) : 'Sin fecha'}</dd>
                {p.movement && (
                  <>
                    <dt className="text-muted-foreground">Compra</dt>
                    <dd className="num text-right font-medium">
                      {dmy(p.movement.date)} · {p.movement.description} · {fmt.money(p.movement.amount)}
                    </dd>
                  </>
                )}
              </dl>
              {p.status === 'active' && <p className="text-sm text-muted-foreground">{suggestionText(p, fmt)}</p>}

              <section aria-label="Contado o meses sin intereses" className="grid gap-2">
                <h3 className="text-sm font-semibold">{p.kind === 'purchase' ? 'Contado o meses sin intereses' : 'Si lo pagaras a meses sin intereses'}</h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[0.8125rem] text-muted-foreground">
                      <th className="py-1 font-medium">Forma de pago</th>
                      <th className="py-1 text-right font-medium">Pago mensual</th>
                      <th className="py-1 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {p.purchase_options.map((o) => (
                      <tr key={o.installments}>
                        <td className="py-1.5">{o.installments === 1 ? 'Contado' : `${o.installments} meses sin intereses`}</td>
                        <td className="num py-1.5 text-right">{fmt.money(o.monthly)}</td>
                        <td className="num py-1.5 text-right">{fmt.money(o.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[0.8125rem] text-muted-foreground">Sin intereses el total es igual al contado.</p>
              </section>
              {/* Fase 9-2: crédito con intereses (enganche, tasa, plazo, IVA) contra contado y MSI. */}
              {p.status === 'active' && <CreditSimulator key={p.id} price={p.target_amount} fmt={fmt} />}

              <section aria-label="Aportaciones" className="grid gap-2">
                <h3 className="text-sm font-semibold">Aportaciones ({p.contributions.length})</h3>
                {p.contributions.length === 0 ? (
                  <EmptyState>Aún no hay aportaciones.</EmptyState>
                ) : (
                  <ul className="divide-y divide-border text-sm" aria-label="Historial de aportaciones">
                    {p.contributions.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0">
                          <span className="num text-muted-foreground">{dmy(c.date)}</span>
                          {c.note ? ` · ${c.note}` : ''}
                          {c.recurring ? <span className="text-muted-foreground"> · recurrente</span> : null}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className={`num font-medium ${Number(c.amount) < 0 ? 'text-negative' : ''}`}>{fmt.signedMoney(c.amount)}</span>
                          {!c.recurring && p.status === 'active' && (
                            <Button size="sm" variant="ghost" aria-label={`Deshacer aportación del ${dmy(c.date)}`} onClick={() => !undo.isPending && undo.mutate(c.id)}>
                              Deshacer
                            </Button>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {undo.isError && (
                  <p role="alert" className="text-sm text-destructive">
                    {errorMessage(undo.error)}
                  </p>
                )}
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
