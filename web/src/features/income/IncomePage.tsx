import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { CircleCheck, CircleSlash, Download, MoreHorizontal, Plus, Zap } from 'lucide-react';
import { SelectField } from '@/features/movements/forms/fields';
import type { Client, Job, JobsResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { jobsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { clientsQuery, jobsQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { ClientFormDialog, ConfirmDialog, JobFormDialog, PaymentDialog, QuickSaleDialog } from './JobDialogs';
import { coveredPct, jobKindLabel, jobStatusLabel, KIND_OPTIONS, parseIncomeFilters, refundBadge, type IncomeFilters } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — "Ingresos extra": trabajos (abiertos con su avance y próximo cobro
// esperado; cobrados y cancelados plegados) y clientes (`?tab=clients`). Alta de
// trabajo, venta de servicio (trabajo + cobro) y Excel. El por cobrar de trabajos
// suma al patrimonio total, aparte del de préstamos. Fase 11-2: tipo (servicio |
// artículo) y origen; filtros `?kind=&origin=` en la URL (también para el Excel);
// "Venta rápida" = registro rápido de venta (sin inventario ni costo).
// ─────────────────────────────────────────────────────────────────────────

export type IncomeTab = 'jobs' | 'clients';
export type IncomeSearch = { tab?: 'clients' } & IncomeFilters;
export function parseIncomeSearch(raw: Record<string, unknown>): IncomeSearch {
  return raw.tab === 'clients' ? { tab: 'clients' } : parseIncomeFilters(raw);
}

export function IncomePage({ tab = 'jobs', filters = {} }: { tab?: IncomeTab; filters?: IncomeFilters }) {
  const [dialog, setDialog] = useState<'job' | 'quick' | 'client' | null>(null);
  const [notice, setNotice] = useState('');
  const exporter = useMutation({ mutationFn: () => jobsApi.exportAll(tab === 'jobs' ? filters : {}), onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  const close = (o: boolean) => !o && setDialog(null);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title="Ingresos extra"
          description="Trabajos y ventas (servicios o artículos) y sus cobros. Cada cobro entra a tu cuenta como ingreso de su fuente; los gastos ligados (p. ej., la mercancía) restan de su ganancia. Sin inventario."
        />
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'clients' ? (
            <Button size="lg" className="h-10" onClick={() => setDialog('client')}>
              <Plus aria-hidden="true" />
              Nuevo cliente
            </Button>
          ) : (
            <>
              <Button size="lg" className="h-10" onClick={() => setDialog('job')}>
                <Plus aria-hidden="true" />
                Nuevo trabajo o venta
              </Button>
              <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog('quick')}>
                <Zap aria-hidden="true" />
                Venta rápida
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={exporter.isPending || undefined}
            onClick={() => !exporter.isPending && exporter.mutate()}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar'}
          </Button>
        </div>
      </div>

      <nav aria-label="Ingresos extra" className="flex gap-1 border-b border-border">
        {(
          [
            ['jobs', 'Trabajos', {}],
            ['clients', 'Clientes', { tab: 'clients' as const }],
          ] as const
        ).map(([key, label, search]) => (
          <Link
            key={key}
            to="/income"
            search={search}
            aria-current={tab === key ? 'page' : undefined}
            className={
              tab === key
                ? '-mb-px border-b-2 border-primary px-3 pb-2 text-sm font-semibold text-foreground'
                : 'px-3 pb-2 text-sm text-muted-foreground hover:text-foreground'
            }
          >
            {label}
          </Link>
        ))}
      </nav>

      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {exporter.isError && <p role="alert" className="text-sm text-destructive">{errorMessage(exporter.error)}</p>}

      {tab === 'clients' ? <ClientsSection onNotice={setNotice} /> : <JobsSection filters={filters} onNotice={setNotice} />}

      <JobFormDialog open={dialog === 'job'} onOpenChange={close} onSaved={setNotice} />
      <QuickSaleDialog open={dialog === 'quick'} onOpenChange={close} onSaved={setNotice} />
      <ClientFormDialog open={dialog === 'client'} onOpenChange={close} onSaved={setNotice} />
    </div>
  );
}

// Filtros: tipo y origen ('' = sin origen). Las opciones de origen salen de la lista sin filtrar.
const ALL = '__all__';
const NO_ORIGIN = '__none__';
function Filters({ filters, origins }: { filters: IncomeFilters; origins: string[] }) {
  const navigate = useNavigate();
  const go = (f: IncomeFilters) => void navigate({ to: '/income', search: f, replace: true });
  const known = filters.origin && !origins.some((o) => o.toLocaleLowerCase('es') === filters.origin!.toLocaleLowerCase('es')) ? [filters.origin] : [];
  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filtros">
      <div className="w-48">
        <SelectField
          label="Tipo"
          value={filters.kind ?? ALL}
          onChange={(v) => go({ ...filters, kind: v === ALL ? undefined : (v as IncomeFilters['kind']) })}
          options={[{ value: ALL, label: 'Todos' }, ...KIND_OPTIONS.map((o) => ({ value: o.value, label: o.label === 'Servicio' ? 'Servicios' : 'Artículos' }))]}
          placeholder="Todos"
        />
      </div>
      <div className="w-56">
        <SelectField
          label="Origen"
          value={filters.origin === undefined ? ALL : filters.origin === '' ? NO_ORIGIN : filters.origin}
          onChange={(v) => go({ ...filters, origin: v === ALL ? undefined : v === NO_ORIGIN ? '' : v })}
          options={[{ value: ALL, label: 'Todos' }, ...[...origins, ...known].map((o) => ({ value: o, label: o })), { value: NO_ORIGIN, label: 'Sin origen' }]}
          placeholder="Todos"
        />
      </div>
      {(filters.kind || filters.origin !== undefined) && (
        <Button variant="ghost" className="h-10" onClick={() => go({})}>
          Quitar filtros
        </Button>
      )}
    </div>
  );
}

function JobsSection({ filters, onNotice }: { filters: IncomeFilters; onNotice: (m: string) => void }) {
  const fmt = useFormatters();
  const all = useQuery(jobsQuery());
  const filtered = filters.kind !== undefined || filters.origin !== undefined;
  const fq = useQuery({ ...jobsQuery('all', filters), enabled: filtered });
  const q = filtered ? fq : all;
  const [paying, setPaying] = useState<Job | null>(null);
  const filterBar = <Filters filters={filters} origins={all.data?.origins ?? []} />;
  if (q.isPending) {
    return (
      <>
        {filtered && filterBar}
        <Block title="Trabajos y ventas">
          <LoadingRows rows={3} label="Cargando trabajos y ventas" />
        </Block>
      </>
    );
  }
  if (q.isError) {
    return (
      <>
        {filtered && filterBar}
        <Block title="Trabajos y ventas">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      </>
    );
  }
  const open = q.data.items.filter((j) => j.status === 'open');
  const closed = q.data.items.filter((j) => j.status !== 'open');
  return (
    <>
      {filterBar}
      <Totals data={q.data} fmt={fmt} filtered={filtered} />
      <Block title={`Abiertos (${open.length})`}>
        {open.length === 0 ? (
          <EmptyState>
            {filtered ? 'Nada por cobrar con estos filtros.' : 'No tienes trabajos ni ventas por cobrar. Registra uno al acordarlo, o usa “Venta rápida” si ya te pagaron.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border" aria-label="Trabajos abiertos">
            {open.map((j) => (
              <JobRow key={j.id} j={j} fmt={fmt} onPay={() => setPaying(j)} />
            ))}
          </ul>
        )}
      </Block>
      {closed.length > 0 && (
        <details className="rounded-card border border-border bg-card px-6 py-4">
          <summary className="cursor-pointer font-semibold">Cobrados y cancelados ({closed.length})</summary>
          <ul className="mt-3 divide-y divide-border text-sm" aria-label="Trabajos cobrados y cancelados">
            {closed.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link to="/income/$jobId" params={{ jobId: j.id }} className="font-medium text-link hover:underline">
                    {j.description}
                  </Link>
                  <KindOrigin j={j} />
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  {j.status === 'collected' ? (
                    <CircleCheck className="size-4 text-positive" aria-hidden="true" />
                  ) : (
                    <CircleSlash className="size-4 text-warning" aria-hidden="true" />
                  )}
                  {refundBadge(j) ?? jobStatusLabel(j.status)}
                  {j.refund_state === 'partial' ? (
                    <>
                      {' '}
                      · devuelto <span className="num">{fmt.money(j.refunded ?? '0')}</span>
                    </>
                  ) : null}{' '}
                  · ingreso <span className="num">{fmt.money(j.income)}</span> · ganancia neta{' '}
                  <span className="num">{fmt.money(j.net_profit)}</span>
                  {j.written_off ? (
                    <>
                      {' '}
                      · no recuperado <span className="num">{fmt.money(j.written_off)}</span>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <PaymentDialog job={paying} onOpenChange={(o) => !o && setPaying(null)} onSaved={onNotice} />
    </>
  );
}

/** Tipo y origen de la fila (Fase 11-2). */
function KindOrigin({ j }: { j: Job }) {
  return (
    <span className="text-[0.8125rem] text-muted-foreground">
      {jobKindLabel(j.kind ?? 'service')}
      {j.origin ? ` · ${j.origin}` : ''}
    </span>
  );
}

function Totals({ data, fmt, filtered }: { data: JobsResponse; fmt: Formatters; filtered: boolean }) {
  return (
    <Block title={filtered ? 'Resumen (filtrado)' : 'Resumen'}>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Por cobrar de trabajos y ventas</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(data.totals.receivable)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Abiertos</dt>
          <dd className="num text-2xl font-semibold text-foreground">{data.totals.open_count}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Cobros esperados vencidos</dt>
          <dd className="num text-2xl font-semibold text-foreground">{data.totals.overdue_count}</dd>
        </div>
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">Suma a tu patrimonio total, aparte del por cobrar de préstamos. Los cobros esperados entran a la proyección en su mes (los vencidos no).</p>
    </Block>
  );
}

function JobRow({ j, fmt, onPay }: { j: Job; fmt: Formatters; onPay: () => void }) {
  const pct = coveredPct(j);
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-4">
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/income/$jobId" params={{ jobId: j.id }} className="text-base font-semibold text-link hover:underline">
            {j.description}
          </Link>
          <KindOrigin j={j} />
          {j.client && <span className="text-[0.8125rem] text-muted-foreground">{j.client.name}</span>}
          {j.invoiced && <Badge variant="outline">Con factura</Badge>}
          <Badge variant="outline">{categoryLabel(j.income_category)}</Badge>
        </div>
        <div role="img" aria-label={`Cobrado: ${pct} % de ${fmt.money(j.agreed_amount)}`} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="num text-sm text-foreground">
          Por cobrar {fmt.money(j.receivable)} de {fmt.money(j.agreed_amount)} · recibido {fmt.money(j.received)}
        </p>
        {j.next_expected && (
          <p className={`num text-[0.8125rem] ${j.next_expected.overdue ? 'text-warning' : 'text-muted-foreground'}`}>
            {j.next_expected.overdue ? 'Vencido' : 'Próximo cobro'}: {dmy(j.next_expected.due_date)} · {fmt.money(j.next_expected.remaining)}
          </p>
        )}
      </div>
      <Button size="sm" onClick={onPay}>
        Registrar cobro
      </Button>
    </li>
  );
}

function ClientsSection({ onNotice }: { onNotice: (m: string) => void }) {
  const fmt = useFormatters();
  const q = useQuery(clientsQuery());
  const [editing, setEditing] = useState<Client | null>(null);
  const [removing, setRemoving] = useState<Client | null>(null);
  if (q.isPending) {
    return (
      <Block title="Clientes">
        <LoadingRows rows={3} label="Cargando clientes" />
      </Block>
    );
  }
  if (q.isError) {
    return (
      <Block title="Clientes">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Block>
    );
  }
  return (
    <Block title={`Clientes (${q.data.items.length})`}>
      {q.data.items.length === 0 ? (
        <EmptyState>Aún no tienes clientes. Se crean al registrar un trabajo o aquí.</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label="Clientes">
          {q.data.items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="font-medium text-foreground">{c.name}</span>
                <span className="num text-[0.8125rem] text-muted-foreground">
                  {c.jobs_count} {c.jobs_count === 1 ? 'trabajo' : 'trabajos'} · {c.open_count} abiertos · por cobrar {fmt.money(c.receivable)}
                  {c.note ? ` · ${c.note}` : ''}
                </span>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" className="size-9" aria-label={`Acciones de ${c.name}`}>
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setEditing(c)}>Editar</DropdownMenuItem>
                  {c.jobs_count === 0 && (
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(c)}>
                      Borrar
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}
      <ClientFormDialog open={editing !== null} client={editing ?? undefined} onOpenChange={(o) => !o && setEditing(null)} onSaved={onNotice} />
      <ConfirmDialog
        open={removing !== null}
        title={`¿Borrar a ${removing?.name ?? ''}?`}
        description="El cliente no tiene trabajos. Esta acción no se puede deshacer."
        confirmLabel="Borrar cliente"
        busyLabel="Borrando…"
        onConfirm={() => jobsApi.removeClient(removing!.id).then(() => onNotice(`Cliente borrado: ${removing!.name}`))}
        onOpenChange={(o) => !o && setRemoving(null)}
      />
    </Block>
  );
}
