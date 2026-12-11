import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleCheck, Download, Plus } from 'lucide-react';
import type { Loan, LoansResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { saveBlob } from '@/lib/api/client';
import { loansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { dmy, dmyInstant } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { loansQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { LoanFormDialog } from './LoanFormDialog';
import { GivenFormDialog, GivenLoansSection } from './GivenLoans';
import { loanFrequencyLabel, loanKindLabel, principalProgress } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — página "Préstamos" (Patrimonio). Pestaña Recibidos: totales
// (pendiente, pagos de este mes, próximo pago), los activos con su avance y los
// liquidados plegados; pestaña Otorgados (Fase 9-2, `?tab=given`). NO entran en la
// posición neta: aquí se ve lo que debes aparte.
// ─────────────────────────────────────────────────────────────────────────

export type LoansTab = 'received' | 'given';
export function parseLoansSearch(raw: Record<string, unknown>): { tab?: 'given' } {
  return raw.tab === 'given' ? { tab: 'given' } : {};
}

export function LoansPage({ tab = 'received' }: { tab?: LoansTab }) {
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const exporter = useMutation({ mutationFn: loansApi.exportList, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title="Préstamos"
          description={
            tab === 'given'
              ? 'Lo que prestaste y lo que te han pagado. Prestar y cobrar mueven tu cuenta, pero no son gasto ni ingreso.'
              : 'Lo que debes, con su tabla de pagos. Los pagos se confirman desde Recurrentes y salen de tu cuenta de débito.'
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="lg" className="h-10" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {tab === 'given' ? 'Nuevo préstamo otorgado' : 'Nuevo préstamo'}
          </Button>
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={exporter.isPending || undefined}
            onClick={() => !exporter.isPending && exporter.mutate()}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar lista'}
          </Button>
        </div>
      </div>

      <nav aria-label="Tipo de préstamo" className="flex gap-1 border-b border-border">
        {(
          [
            ['received', 'Recibidos', {}],
            ['given', 'Otorgados', { tab: 'given' as const }],
          ] as const
        ).map(([key, label, search]) => (
          <Link
            key={key}
            to="/loans"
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

      {tab === 'given' ? <GivenLoansSection onNotice={setNotice} /> : <ReceivedSection />}

      {tab === 'given' ? (
        <GivenFormDialog open={creating} onOpenChange={setCreating} onSaved={setNotice} />
      ) : (
        <LoanFormDialog open={creating} onOpenChange={setCreating} onSaved={setNotice} />
      )}
    </div>
  );
}

function ReceivedSection() {
  const fmt = useFormatters();
  const q = useQuery(loansQuery());
  const active = q.data?.items.filter((l) => l.status === 'active') ?? [];
  const closed = q.data?.items.filter((l) => l.status !== 'active') ?? [];
  if (q.isPending) {
    return (
      <Block title="Préstamos recibidos">
        <LoadingRows rows={3} label="Cargando préstamos" />
      </Block>
    );
  }
  if (q.isError) {
    return (
      <Block title="Préstamos recibidos">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Block>
    );
  }
  return (
    <>
      <LoanTotals data={q.data} fmt={fmt} />
      <Block title={`Activos (${active.length})`}>
        {active.length === 0 ? (
          <EmptyState>No tienes préstamos activos. Registra uno para ver su tabla de pagos y lo que te falta.</EmptyState>
        ) : (
          <ul className="divide-y divide-border" aria-label="Préstamos activos">
            {active.map((l) => (
              <LoanRow key={l.id} l={l} fmt={fmt} />
            ))}
          </ul>
        )}
      </Block>
      {closed.length > 0 && (
        <details className="rounded-card border border-border bg-card px-6 py-4">
          <summary className="cursor-pointer font-semibold">Liquidados ({closed.length})</summary>
          <ul className="mt-3 divide-y divide-border text-sm" aria-label="Préstamos liquidados">
            {closed.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <Link to="/loans/$loanId" params={{ loanId: l.id }} className="font-medium text-foreground hover:text-link hover:underline">
                  {l.lender}
                </Link>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <CircleCheck className="size-4 text-positive" aria-hidden="true" />
                  {loanKindLabel(l.kind)} · {fmt.money(l.principal)} · liquidado el <span className="num">{l.paid_off_at ? dmyInstant(l.paid_off_at) : '—'}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function LoanTotals({ data, fmt }: { data: LoansResponse; fmt: Formatters }) {
  const t = data.totals;
  return (
    <Block title="Resumen">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Saldo pendiente</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(t.outstanding)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Pagos de este mes</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(t.payment_this_month)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Próximo pago</dt>
          <dd className="num text-2xl font-semibold text-foreground">{t.next_due ? dmy(t.next_due) : '—'}</dd>
        </div>
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">No se resta de tu posición neta: se muestra aparte en el Resumen.</p>
    </Block>
  );
}

function LoanRow({ l, fmt }: { l: Loan; fmt: Formatters }) {
  const pct = principalProgress(l);
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-4">
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/loans/$loanId" params={{ loanId: l.id }} className="text-base font-semibold text-foreground underline-offset-4 hover:text-link hover:underline">
            {l.lender}
          </Link>
          <Badge variant="outline">{loanKindLabel(l.kind)}</Badge>
          <span className="num text-[0.8125rem] text-muted-foreground">
            {Number(l.annual_rate)} % anual · {loanFrequencyLabel(l.frequency)}
            {l.vat_on_interest ? ' · IVA sobre intereses' : ''}
          </span>
        </div>
        <div role="img" aria-label={`Capital pagado: ${pct} % de ${fmt.money(l.principal)}`} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="num text-sm text-foreground">
          Debes {fmt.money(l.outstanding)} de {fmt.money(l.principal)} · {l.payments_made} de {l.payments_made + l.payments_left} pagos
        </p>
      </div>
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Cuota</dt>
        <dd className="num text-right font-medium">{l.current_payment ? fmt.money(l.current_payment) : '—'}</dd>
        <dt className="text-muted-foreground">Próximo pago</dt>
        <dd className="num text-right font-medium">{l.next_due ? dmy(l.next_due) : '—'}</dd>
        <dt className="text-muted-foreground">Termina</dt>
        <dd className="num text-right font-medium">{l.last_due ? dmy(l.last_due) : '—'}</dd>
      </dl>
    </li>
  );
}
