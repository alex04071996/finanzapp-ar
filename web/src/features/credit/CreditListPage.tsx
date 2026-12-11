import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { MoreHorizontal, Plus } from 'lucide-react';
import type { CreditCardOverview } from '@finanzapp/contracts';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { creditOverviewQuery } from '@/lib/queries';
import { ArchiveCardDialog, CardFormDialog, useUnarchiveCard } from './CardDialogs';
import { cutoffLabel } from './logic';
import { DueChip, ExportButton, Stat } from './shared';

// /credit — lista de tarjetas (Fase 3c-2). Cifras de GET /credit/cards/overview
// (la misma fuente que su Excel y que el Resumen).
export function CreditListPage({ archived }: { archived: boolean }) {
  const fmt = useFormatters();
  const navigate = useNavigate({ from: '/credit/' });
  const q = useQuery(creditOverviewQuery(archived));
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<CreditCardOverview | 'new' | null>(null);
  const [archiving, setArchiving] = useState<CreditCardOverview | null>(null);
  const unarchive = useUnarchiveCard(setNotice);
  const switchId = useId();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Crédito" description="Tus tarjetas, su deuda y sus próximas fechas." />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Switch
              id={switchId}
              checked={archived}
              onCheckedChange={(v) => void navigate({ search: v ? { archived: true } : {}, replace: true })}
            />
            <Label htmlFor={switchId} className="cursor-pointer">
              Ver archivadas
            </Label>
          </div>
          <ExportButton run={() => creditApi.exportCards(archived)} />
          <Button size="lg" className="h-10" onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            Nueva tarjeta
          </Button>
        </div>
      </div>

      {q.isPending ? (
        <div role="status" aria-label="Cargando tarjetas" className="grid gap-4">
          <Skeleton className="h-24" />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-48" />
            ))}
          </div>
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <section aria-label="Totales de crédito" className="grid grid-cols-1 gap-4 rounded-card border border-border bg-card px-6 py-5 sm:grid-cols-3">
            <Stat label="Deuda a pagar" value={fmt.money(q.data.totals.deuda_a_pagar)} hint="Ciclos cerrados con saldo" emphasis />
            <Stat label="Deuda total con cuotas" value={fmt.money(q.data.totals.deuda_total_con_cuotas)} hint="Incluye cuotas futuras de compras a meses" emphasis />
            <Stat label="Cashback acumulado" value={fmt.money(q.data.totals.cashback)} emphasis />
          </section>

          {q.data.items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-card py-6">
              <EmptyState>{archived ? 'No hay tarjetas.' : 'Aún no tienes tarjetas activas.'}</EmptyState>
              <Button onClick={() => setEditing('new')}>Crear la primera tarjeta</Button>
            </div>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4" aria-label="Tarjetas">
              {q.data.items.map((c) => (
                <li key={c.id} className="flex flex-col gap-4 rounded-card border border-border bg-card px-6 py-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold">
                        <Link to="/credit/$cardId" params={{ cardId: c.id }} className="text-foreground hover:underline">
                          {c.name}
                        </Link>
                        {c.archived_at && (
                          <span className="ml-2 rounded-full bg-muted px-2 py-0.5 align-middle text-xs font-medium text-muted-foreground">
                            Archivada
                          </span>
                        )}
                      </h2>
                      <p className="text-[0.8125rem] text-muted-foreground">
                        Corte día {c.cut_off_day} · Pago día {c.payment_due_day}
                      </p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Acciones de ${c.name}`}>
                          <MoreHorizontal aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {c.archived_at ? (
                          <DropdownMenuItem onSelect={() => unarchive.mutate(c)}>Restaurar</DropdownMenuItem>
                        ) : (
                          <>
                            <DropdownMenuItem onSelect={() => setEditing(c)}>Editar</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setArchiving(c)}>Archivar</DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div>
                      <dt className="text-[0.8125rem] text-muted-foreground">Deuda a pagar</dt>
                      <dd className="num text-lg font-semibold">{fmt.money(c.deuda_a_pagar)}</dd>
                    </div>
                    <div>
                      <dt className="text-[0.8125rem] text-muted-foreground">Deuda total</dt>
                      <dd className="num text-lg font-semibold">{fmt.money(c.deuda_total_con_cuotas)}</dd>
                      {Number(c.cuotas_futuras) > 0 && (
                        <dd className="text-xs text-muted-foreground">incl. {fmt.money(c.cuotas_futuras)} en cuotas futuras</dd>
                      )}
                    </div>
                    <div>
                      <dt className="text-[0.8125rem] text-muted-foreground">Fecha límite</dt>
                      <dd className="flex flex-wrap items-center gap-2">
                        {c.proximo_pago ? (
                          <>
                            <span className="num">{dmy(c.proximo_pago.date)}</span>
                            {Number(c.deuda_total) > 0 && <DueChip days={c.proximo_pago.days_until} />}
                          </>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[0.8125rem] text-muted-foreground">Próximo corte</dt>
                      <dd>
                        {c.proximo_corte ? (
                          <>
                            <span className="num">{dmy(c.proximo_corte.date)}</span>
                            <span className="block text-xs text-muted-foreground">{cutoffLabel(c.proximo_corte.days_until)}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                  </dl>
                  {Number(c.cashback_balance) > 0 && (
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Cashback: <span className="num font-medium text-positive">{fmt.money(c.cashback_balance)}</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {unarchive.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo restaurar: {errorMessage(unarchive.error)}
        </p>
      )}
      <p className="sr-only" role="status">
        {notice}
      </p>

      <CardFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        card={editing && editing !== 'new' ? editing : undefined}
        onSaved={setNotice}
      />
      {archiving && (
        <ArchiveCardDialog
          card={archiving}
          canArchive={archiving.can_archive}
          open
          onOpenChange={(o) => !o && setArchiving(null)}
          onDone={setNotice}
        />
      )}
    </div>
  );
}
