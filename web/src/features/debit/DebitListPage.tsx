import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { MoreHorizontal, Plus } from 'lucide-react';
import type { DebitAccountOverview } from '@finanzapp/contracts';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ExportButton, Stat } from '@/features/credit/shared';
import { EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { debitApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { useFormatters } from '@/lib/format';
import { debitOverviewQuery } from '@/lib/queries';
import { AccountFormDialog, ArchiveAccountDialog, useUnarchiveAccount } from './AccountDialogs';
import { investmentLine } from './logic';
import { TypeChip } from './shared';

// /debit — lista de cuentas de débito (Fase 3c-3). Cifras de
// GET /debit/accounts/overview (la misma fuente que su Excel).
export function DebitListPage({ archived }: { archived: boolean }) {
  const fmt = useFormatters();
  const navigate = useNavigate({ from: '/debit/' });
  const q = useQuery(debitOverviewQuery(archived));
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<DebitAccountOverview | 'new' | null>(null);
  const [archiving, setArchiving] = useState<DebitAccountOverview | null>(null);
  const unarchive = useUnarchiveAccount(setNotice);
  const switchId = useId();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Débito" description="Tus cuentas, su saldo, su excedente y sus rendimientos." />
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
          <ExportButton run={() => debitApi.exportAccounts(archived)} />
          <Button size="lg" className="h-10" onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            Nueva cuenta
          </Button>
        </div>
      </div>

      {q.isPending ? (
        <div role="status" aria-label="Cargando cuentas" className="grid gap-4">
          <Skeleton className="h-24" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-44" />
            ))}
          </div>
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <section aria-label="Totales de débito" className="grid grid-cols-1 gap-4 rounded-card border border-border bg-card px-6 py-5 sm:grid-cols-3">
            <Stat label="Saldo total en débito" value={fmt.money(q.data.totals.total_balance)} hint="Cuentas activas, incluido el excedente" emphasis />
            <Stat label="En excedentes" value={fmt.money(q.data.totals.excedentes)} hint="Lo que pasa del tope de cada cuenta" emphasis />
            <Stat
              label="Rendimientos del mes"
              value={fmt.signedMoney(q.data.totals.interest_month)}
              hint={`Mes anterior: ${fmt.money(q.data.totals.interest_prev_month)}`}
              emphasis
            />
          </section>

          {q.data.items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-card py-6">
              <EmptyState>{archived ? 'No hay cuentas.' : 'Aún no tienes cuentas activas.'}</EmptyState>
              <Button onClick={() => setEditing('new')}>Crear la primera cuenta</Button>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Cuentas">
              {q.data.items.map((a) => (
                <li key={a.id} className="flex flex-col gap-3 rounded-card border border-border bg-card px-6 py-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">
                          <Link to="/debit/$accountId" params={{ accountId: a.id }} className="text-foreground hover:underline">
                            {a.name}
                          </Link>
                        </h2>
                        <TypeChip type={a.type} />
                        {a.archived_at && (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Archivada</span>
                        )}
                      </div>
                      {a.investment_config && (
                        <p className="text-[0.8125rem] text-muted-foreground">
                          {investmentLine(a.investment_config)}
                          {a.investment_config.cap_amount && <> · tope {fmt.money(a.investment_config.cap_amount)}</>}
                        </p>
                      )}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Acciones de ${a.name}`}>
                          <MoreHorizontal aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {a.archived_at ? (
                          <DropdownMenuItem onSelect={() => unarchive.mutate(a)}>Restaurar</DropdownMenuItem>
                        ) : (
                          <>
                            <DropdownMenuItem onSelect={() => setEditing(a)}>Editar</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setArchiving(a)}>Archivar</DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div>
                    <span className="sr-only">Saldo total: </span>
                    <span className="num text-[1.75rem] leading-tight font-semibold">{fmt.money(a.total_balance)}</span>
                    {a.excedente && (
                      <p className="text-[0.8125rem] text-muted-foreground">
                        Principal <span className="num text-foreground">{fmt.money(a.principal_balance)}</span> · Excedente{' '}
                        <span className="num text-foreground">{fmt.money(a.excedente.balance)}</span>
                      </p>
                    )}
                  </div>

                  {a.type === 'investment' && (
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Rendimientos del mes:{' '}
                      <span className={`num font-medium ${Number(a.interest_month) > 0 ? 'text-positive' : 'text-foreground'}`}>
                        {fmt.signedMoney(a.interest_month)}
                      </span>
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

      <AccountFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        account={editing && editing !== 'new' ? editing : undefined}
        onSaved={setNotice}
      />
      {archiving && <ArchiveAccountDialog account={archiving} open onOpenChange={(o) => !o && setArchiving(null)} onDone={setNotice} />}
    </div>
  );
}
