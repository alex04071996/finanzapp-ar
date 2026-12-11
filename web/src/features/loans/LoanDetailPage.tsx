import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, Download, HandCoins, MoreHorizontal } from 'lucide-react';
import type { LoanDetail } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { saveBlob } from '@/lib/api/client';
import { loansApi } from '@/lib/api/endpoints';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { loanDetailQuery } from '@/lib/queries';
import { Breadcrumbs, CRUMB_LINK } from '@/features/credit/shared';
import { Block, EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { EditLoanDialog, PrepaymentDialog, ReconcileDialog } from './LoanDialogs';
import { loanKindLabel, PREPAYMENT_LABELS, principalProgress } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — detalle de un préstamo: saldo y avance, la tabla de amortización
// (pagadas atenuadas y con marca), los pagos con su desglose, abonos y
// conciliaciones. Los pagos se confirman en Recurrentes (pendientes de confirmar).
// ─────────────────────────────────────────────────────────────────────────

type DialogKind = 'prepay' | 'reconcile' | 'edit' | null;

export function LoanDetailPage({ loanId }: { loanId: string }) {
  const fmt = useFormatters();
  const q = useQuery(loanDetailQuery(loanId));
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notice, setNotice] = useState('');
  const exporter = useMutation({ mutationFn: () => loansApi.export(loanId), onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });

  if (q.isPending) {
    return (
      <div role="status" aria-label="Cargando préstamo" className="grid gap-4">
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
        <Link to="/loans" className={CRUMB_LINK}>
          Volver a Préstamos
        </Link>
      </div>
    );
  }
  const l = q.data;
  const active = l.status === 'active';
  const close = () => setDialog(null);

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="loans" to="/loans" className={CRUMB_LINK}>
            Préstamos
          </Link>,
        ]}
        current={l.lender}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="flex items-center gap-3 text-[1.875rem] font-semibold tracking-[-0.01em]">
              <HandCoins className="size-7 text-muted-foreground" aria-hidden="true" />
              {l.lender}
            </h1>
            <Badge variant="outline">{loanKindLabel(l.kind)}</Badge>
            {!active && <Badge>Liquidado</Badge>}
          </div>
          <p className="num mt-1 text-sm text-muted-foreground">
            {fmt.money(l.principal)} al {Number(l.annual_rate)} % anual · {l.term_payments} pagos {l.frequency === 'monthly' ? 'mensuales' : 'quincenales (15 y último)'}
            {l.vat_on_interest ? ' · con IVA sobre intereses' : ' · sin IVA'} · pagos desde {l.account.name}
            {l.account.archived ? ' (archivada)' : ''}
          </p>
          {l.note && <p className="mt-1 text-sm text-muted-foreground">{l.note}</p>}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={exporter.isPending || undefined}
            onClick={() => !exporter.isPending && exporter.mutate()}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar a Excel'}
          </Button>
          {active && (
            <>
              <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('reconcile')}>
                Conciliar con el banco
              </Button>
              <Button size="lg" className="h-10" onClick={() => setDialog('prepay')}>
                Abono a capital
              </Button>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="size-10" aria-label="Más acciones">
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog('edit')}>Editar nombre o nota</DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/recurring">Confirmar pagos en Recurrentes</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      <Overview l={l} fmt={fmt} />
      <ScheduleTable l={l} fmt={fmt} />
      <div className="grid gap-5 lg:grid-cols-2">
        <PaymentsBlock l={l} fmt={fmt} />
        <AdjustmentsBlock l={l} fmt={fmt} />
      </div>

      <PrepaymentDialog loan={dialog === 'prepay' ? l : null} onOpenChange={(o) => !o && close()} onSaved={setNotice} />
      <ReconcileDialog loan={dialog === 'reconcile' ? l : null} onOpenChange={(o) => !o && close()} onSaved={setNotice} />
      <EditLoanDialog loan={dialog === 'edit' ? l : null} onOpenChange={(o) => !o && close()} onSaved={setNotice} />
    </div>
  );
}

function Overview({ l, fmt }: { l: LoanDetail; fmt: Formatters }) {
  const pct = principalProgress(l);
  const stat = (label: string, value: string, sub?: string) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
      <dd className="num text-2xl font-semibold text-foreground">{value}</dd>
      {sub && <dd className="num text-[0.8125rem] text-muted-foreground">{sub}</dd>}
    </div>
  );
  return (
    <Block title="Situación">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-x-10 gap-y-4">
        {stat('Saldo pendiente', fmt.money(l.outstanding), `de ${fmt.money(l.principal)}`)}
        {stat('Cuota vigente', l.current_payment ? fmt.money(l.current_payment) : '—', l.next_due ? `próximo pago ${dmy(l.next_due)}` : undefined)}
        {stat('Pagos', `${l.payments_made} de ${l.payments_made + l.payments_left}`, l.last_due ? `termina el ${dmy(l.last_due)}` : undefined)}
        {stat('Intereses + IVA pagados', fmt.money((Number(l.paid_interest) + Number(l.paid_vat)).toFixed(2)), `capital pagado ${fmt.money(l.paid_principal)}`)}
      </dl>
      <div role="img" aria-label={`Capital pagado: ${pct} %`} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">El capital no cuenta como gasto; los intereses y su IVA sí (categoría Comisiones e intereses).</p>
    </Block>
  );
}

function ScheduleTable({ l, fmt }: { l: LoanDetail; fmt: Formatters }) {
  return (
    <Block title="Tabla de amortización">
      <div className="max-h-[560px] overflow-auto">
        <table className="w-full min-w-max text-sm">
          <caption className="sr-only">Pagos del préstamo; los pagados aparecen atenuados y marcados</caption>
          <thead className="sticky top-0 bg-card">
            <tr className="text-left text-[0.8125rem] text-muted-foreground">
              <th className="py-1.5 pr-3 font-medium">#</th>
              <th className="py-1.5 pr-3 font-medium">Fecha</th>
              <th className="py-1.5 pl-3 text-right font-medium">Cuota</th>
              <th className="py-1.5 pl-3 text-right font-medium">Capital</th>
              <th className="py-1.5 pl-3 text-right font-medium">Interés</th>
              <th className="py-1.5 pl-3 text-right font-medium">IVA</th>
              <th className="py-1.5 pl-3 text-right font-medium">Saldo</th>
              <th className="py-1.5 pl-3 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {l.schedule.map((r) => (
              <tr key={r.number} className={r.paid ? 'text-muted-foreground' : ''}>
                <td className="num py-1.5 pr-3">{r.number}</td>
                <td className="num py-1.5 pr-3">{dmy(r.due_date)}</td>
                <td className="num py-1.5 pl-3 text-right">{fmt.money(r.payment)}</td>
                <td className="num py-1.5 pl-3 text-right">{fmt.money(r.principal)}</td>
                <td className="num py-1.5 pl-3 text-right">{fmt.money(r.interest)}</td>
                <td className="num py-1.5 pl-3 text-right">{fmt.money(r.vat)}</td>
                <td className="num py-1.5 pl-3 text-right">{fmt.money(r.balance)}</td>
                <td className="py-1.5 pl-3">
                  {r.paid ? (
                    <span className="inline-flex items-center gap-1 align-middle leading-5">
                      <Check className="size-3.5 shrink-0 text-positive" aria-hidden="true" /> Pagado
                    </span>
                  ) : (
                    <span>Pendiente</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Block>
  );
}

function PaymentsBlock({ l, fmt }: { l: LoanDetail; fmt: Formatters }) {
  return (
    <Block title={`Pagos (${l.payments.length})`}>
      {l.payments.length === 0 ? (
        <EmptyState>Aún no hay pagos confirmados. Confírmalos en Recurrentes cuando los hagas.</EmptyState>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {l.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="num">
                {p.number !== null ? `Pago ${p.number}` : 'Pago'} · {dmy(p.date)}
              </span>
              <span className="num text-right">
                <span className="font-medium">{fmt.money(p.amount)}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">
                  capital {fmt.money(p.principal)} · interés {fmt.money(p.interest)} · IVA {fmt.money(p.vat)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

function AdjustmentsBlock({ l, fmt }: { l: LoanDetail; fmt: Formatters }) {
  const empty = l.prepayments.length === 0 && l.reconciliations.length === 0;
  return (
    <Block title="Abonos y conciliaciones">
      {empty ? (
        <EmptyState>Sin abonos extra ni conciliaciones.</EmptyState>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {l.prepayments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span>
                Abono a capital · <span className="num">{dmy(p.date)}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">{PREPAYMENT_LABELS[p.mode] ?? p.mode}</span>
              </span>
              <span className="num font-medium">{fmt.money(p.amount)}</span>
            </li>
          ))}
          {l.reconciliations.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span>
                Conciliación · <span className="num">{dmy(r.date)}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">
                  {r.adopted ? 'Se adoptó el saldo del banco' : 'Solo registrada'} · banco {fmt.money(r.bank_balance)} · app {fmt.money(r.app_balance)}
                </span>
              </span>
              <span className="num font-medium">{fmt.signedMoney(r.difference)}</span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
