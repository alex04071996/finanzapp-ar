import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { BriefcaseBusiness, MoreHorizontal, ShoppingBag, Trash2, Undo2 } from 'lucide-react';
import type { JobDetail, JobPayment, JobRefund } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { jobsApi } from '@/lib/api/endpoints';
import { dmy, dmyInstant } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { jobDetailQuery } from '@/lib/queries';
import { Breadcrumbs, CRUMB_LINK } from '@/features/credit/shared';
import { Block, EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { ConfirmDialog, JobFormDialog, JobLabelsDialog, PaymentDialog, RefundDialog } from './JobDialogs';
import { jobKindLabel, jobStatusLabel, refundBadge } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — detalle de un trabajo: acordado, cubierto y por cobrar; ingreso,
// IVA neto por pagar (solo dato), costos ligados y ganancia neta; cobros
// esperados (los vencidos con texto), cobros con su desglose (se corrigen
// borrando y registrando otra vez) y los gastos ligados. Fase 11-2: tipo y origen
// (en cobrados y cancelados solo se corrigen esos dos); una venta se cancela igual
// que un trabajo y solo si tiene algo por cobrar. Fase 12-1: una cobrada se DEVUELVE
// (total o parcial): sale de una cuenta y resta del ingreso en el mes de la devolución.
// ─────────────────────────────────────────────────────────────────────────

type DialogKind = 'pay' | 'refund' | 'edit' | 'labels' | 'cancel' | 'remove' | null;

export function JobDetailPage({ jobId }: { jobId: string }) {
  const fmt = useFormatters();
  const navigate = useNavigate();
  const q = useQuery(jobDetailQuery(jobId));
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [removingPayment, setRemovingPayment] = useState<JobPayment | null>(null);
  const [removingRefund, setRemovingRefund] = useState<JobRefund | null>(null);
  const [notice, setNotice] = useState('');
  const close = (o: boolean) => !o && setDialog(null);

  if (q.isPending) {
    return (
      <div role="status" aria-label="Cargando trabajo" className="grid gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-36" />
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-card py-8">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        <Link to="/income" className={CRUMB_LINK}>
          Volver a Ingresos extra
        </Link>
      </div>
    );
  }
  const j = q.data;
  const open = j.status === 'open';
  const empty = j.payments.length === 0 && j.cost_items.length === 0;
  const item = j.kind === 'item';
  const noun = item ? 'venta' : 'trabajo';
  const Icon = item ? ShoppingBag : BriefcaseBusiness;
  const refunds = j.refunds ?? [];
  const canRefund = j.status === 'collected' && Number(j.refundable ?? 0) > 0;
  const refundTag = refundBadge(j);

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="income" to="/income" className={CRUMB_LINK}>
            Ingresos extra
          </Link>,
        ]}
        current={j.description}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="flex items-center gap-3 text-[1.875rem] font-semibold tracking-[-0.01em]">
              <Icon className="size-7 text-muted-foreground" aria-hidden="true" />
              {j.description}
            </h1>
            <Badge variant="outline">{jobStatusLabel(j.status)}</Badge>
            {refundTag && <Badge variant="outline">{refundTag}</Badge>}
            <Badge variant="outline">{jobKindLabel(j.kind ?? 'service')}</Badge>
            {j.invoiced && <Badge variant="outline">Con factura</Badge>}
          </div>
          <p className="num mt-1 text-sm text-muted-foreground">
            {j.client ? `${j.client.name} · ` : ''}
            {j.origin ? `${j.origin} · ` : ''}
            {categoryLabel(j.income_category)} · {item ? 'vendido' : 'acordado'} el {dmy(j.date)}
            {j.collected_at ? ` · cobrado el ${dmyInstant(j.collected_at)}` : ''}
            {j.cancelled_at ? ` · cancelado el ${dmyInstant(j.cancelled_at)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && (
            <Button size="lg" className="h-10" onClick={() => setDialog('pay')}>
              Registrar cobro
            </Button>
          )}
          {canRefund && (
            <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog('refund')}>
              <Undo2 aria-hidden="true" />
              Registrar devolución
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="outline" className="size-10" aria-label={item ? 'Más acciones de la venta' : 'Más acciones del trabajo'}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {open ? (
                <DropdownMenuItem onSelect={() => setDialog('edit')}>Editar</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setDialog('labels')}>Corregir tipo y origen</DropdownMenuItem>
              )}
              {open && (
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('cancel')}>
                  Cancelar {noun}
                </DropdownMenuItem>
              )}
              {empty && (
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('remove')}>
                  Borrar {noun}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      <Figures j={j} fmt={fmt} />
      <ExpectedBlock j={j} fmt={fmt} />
      <Block title={`Cobros (${j.payments.length})`}>
        {j.payments.length === 0 ? (
          <EmptyState>Sin cobros todavía.</EmptyState>
        ) : (
          <ul className="divide-y divide-border" aria-label="Cobros del trabajo">
            {j.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="num font-medium text-foreground">
                    {dmy(p.date)} · {fmt.money(p.net_amount)} a {p.account.name}
                    {p.account.archived ? ' (archivada)' : ''}
                  </span>
                  {p.breakdown ? (
                    <span className="num text-[0.8125rem] text-muted-foreground">
                      Subtotal {fmt.money(p.breakdown.subtotal)} + IVA {fmt.money(p.breakdown.vat)} − ret. ISR {fmt.money(p.breakdown.isr_withheld)} − ret. IVA{' '}
                      {fmt.money(p.breakdown.vat_withheld)} · IVA neto por pagar {fmt.money(p.vat_payable)} · ingreso {fmt.money(p.income)}
                    </span>
                  ) : (
                    <span className="text-[0.8125rem] text-muted-foreground">Sin desglose · ingreso {fmt.money(p.income)}</span>
                  )}
                </div>
                {j.status !== 'cancelled' && refunds.length === 0 && (
                  <Button size="icon" variant="ghost" className="size-9" aria-label={`Borrar el cobro del ${dmy(p.date)}`} onClick={() => setRemovingPayment(p)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Block>
      {refunds.length > 0 && (
        <Block title={`Devoluciones (${refunds.length})`}>
          <ul className="divide-y divide-border" aria-label="Devoluciones">
            {refunds.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="num font-medium text-foreground">
                    {dmy(r.date)} · {fmt.money(r.amount)} de {r.account.name}
                    {r.account.archived ? ' (archivada)' : ''}
                  </span>
                  <span className="num text-[0.8125rem] text-muted-foreground">
                    Resta del ingreso {fmt.money(r.income)}
                    {Number(r.vat_info) > 0 ? ` · IVA ${fmt.money(r.vat_info)} (dato)` : ''}
                    {r.note ? ` · ${r.note}` : ''}
                  </span>
                </div>
                {r.deletable && (
                  <Button size="icon" variant="ghost" className="size-9" aria-label={`Borrar la devolución del ${dmy(r.date)}`} onClick={() => setRemovingRefund(r)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[0.8125rem] text-muted-foreground">Con devoluciones, los cobros ya no se borran: primero borra las devoluciones.</p>
        </Block>
      )}
      <Block title={`Costos ligados (${j.cost_items.length})`}>
        {j.cost_items.length === 0 ? (
          <EmptyState>
            Sin costos. Al registrar un gasto o una compra, elige {item ? 'esta venta' : 'este trabajo'} en “Trabajo o venta”. Para uno ya registrado (p. ej., la mercancía), ábrelo en Movimientos y elige {item ? 'la venta' : 'el trabajo'}.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border" aria-label="Costos ligados">
            {j.cost_items.map((c) => (
              <li key={`${c.source}-${c.id}`} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {c.description} <span className="text-muted-foreground">· {c.account.name} · {categoryLabel(c.category)}</span>
                </span>
                <span className="num">
                  {dmy(c.date)} · {fmt.money(c.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Block>
      {j.note && <p className="text-sm text-muted-foreground">Nota: {j.note}</p>}

      <PaymentDialog job={dialog === 'pay' ? j : null} onOpenChange={close} onSaved={setNotice} />
      <RefundDialog job={dialog === 'refund' ? j : null} onOpenChange={close} onSaved={setNotice} />
      <JobFormDialog open={dialog === 'edit'} job={j} onOpenChange={close} onSaved={setNotice} />
      <JobLabelsDialog job={dialog === 'labels' ? j : null} onOpenChange={close} onSaved={setNotice} />
      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`¿Cancelar “${j.description}”?`}
        description={`Quedarán ${fmt.money(j.receivable)} como no recuperado. No se borra nada: sus cobros y costos se conservan, y no se puede reabrir.`}
        confirmLabel={`Cancelar ${noun}`}
        busyLabel="Cancelando…"
        withNote
        onConfirm={(note) => jobsApi.cancel(j.id, { note: note || null }).then(() => setNotice(item ? 'Venta cancelada' : 'Trabajo cancelado'))}
        onOpenChange={close}
      />
      <ConfirmDialog
        open={dialog === 'remove'}
        title={`¿Borrar “${j.description}”?`}
        description="No tiene cobros ni costos. Esta acción no se puede deshacer."
        confirmLabel={`Borrar ${noun}`}
        busyLabel="Borrando…"
        onConfirm={() => jobsApi.remove(j.id).then(() => navigate({ to: '/income' }))}
        onOpenChange={close}
      />
      <ConfirmDialog
        open={removingPayment !== null}
        title="¿Borrar este cobro?"
        description={
          removingPayment
            ? `Se quitan ${fmt.money(removingPayment.net_amount)} de ${removingPayment.account.name} y el trabajo vuelve a tener ese pendiente. Para corregir un cobro, bórralo y regístralo otra vez.`
            : ''
        }
        confirmLabel="Borrar cobro"
        busyLabel="Borrando…"
        onConfirm={() => jobsApi.removePayment(j.id, removingPayment!.id).then(() => setNotice('Cobro borrado'))}
        onOpenChange={(o) => !o && setRemovingPayment(null)}
      />
      <ConfirmDialog
        open={removingRefund !== null}
        title="¿Borrar esta devolución?"
        description={
          removingRefund
            ? `Regresan ${fmt.money(removingRefund.amount)} a ${removingRefund.account.name} y el ingreso vuelve a contarse. Para corregir una devolución, bórrala y regístrala otra vez.`
            : ''
        }
        confirmLabel="Borrar devolución"
        busyLabel="Borrando…"
        onConfirm={() => jobsApi.removeRefund(j.id, removingRefund!.id).then(() => setNotice('Devolución borrada'))}
        onOpenChange={(o) => !o && setRemovingRefund(null)}
      />
    </div>
  );
}

function Figures({ j, fmt }: { j: JobDetail; fmt: Formatters }) {
  const items: [string, string, string?][] = [
    ['Acordado', j.agreed_amount],
    ['Cubierto', j.covered, 'Neto + retenciones de los cobros'],
    [j.status === 'cancelled' ? 'No recuperado' : 'Por cobrar', j.status === 'cancelled' ? (j.written_off ?? '0') : j.receivable],
    ...(Number(j.refunded ?? 0) > 0 ? ([['Devuelto', j.refunded!, 'Sale de la cuenta; resta del ingreso']] as [string, string, string][]) : []),
    ['Ingreso', j.income, Number(j.refunded ?? 0) > 0 ? 'Ya resta lo devuelto' : 'Lo que cuenta en Estadísticas'],
    ['Costos ligados', j.costs],
    ['Ganancia neta', j.net_profit, 'Ingreso − costos'],
  ];
  return (
    <Block title="Cifras">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4">
        {items.map(([label, value, hint]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
            <dd className="num text-xl font-semibold text-foreground">{fmt.money(value)}</dd>
            {hint && <span className="text-[0.75rem] text-muted-foreground">{hint}</span>}
          </div>
        ))}
      </dl>
      {j.invoiced && (
        <p className="num text-[0.8125rem] text-muted-foreground">
          IVA neto por pagar (solo como dato; la app no hace contabilidad fiscal): {fmt.money(j.vat_payable)}
        </p>
      )}
    </Block>
  );
}

function ExpectedBlock({ j, fmt }: { j: JobDetail; fmt: Formatters }) {
  return (
    <Block title="Cobros esperados">
      <ul className="divide-y divide-border" aria-label="Cobros esperados">
        {j.expected_payments.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
            <span className="num">
              {dmy(e.due_date)} · {fmt.money(e.amount)}
            </span>
            <span className={`num ${e.overdue ? 'font-medium text-warning' : 'text-muted-foreground'}`}>
              {Number(e.remaining) === 0 ? 'Cubierto' : `${e.overdue ? 'Vencido · ' : ''}pendiente ${fmt.money(e.remaining)}`}
            </span>
          </li>
        ))}
      </ul>
    </Block>
  );
}
