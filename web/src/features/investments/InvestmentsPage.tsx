import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CalendarClock, CircleAlert, Download, MoreHorizontal, Plus, TrendingDown, TrendingUp } from 'lucide-react';
import type { TermInvestment, TermInvestmentsResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { investmentsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { investmentsQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { CloseInvestmentDialog, DeleteInvestmentDialog, InvestmentFormDialog, type CloseMode } from './InvestmentDialogs';
import { termProgress, termStatusLabel, termTypeLabel } from './logic';
import { PropertiesSection } from '@/features/properties/PropertiesSection';
import { BrokersSection } from '@/features/brokers/BrokersSection';
import { EXPECTED_KEY } from '@/features/brokers/logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — página "Inversiones" (Patrimonio): lo invertido a plazo. Activas
// (por vencimiento; las vencidas sin registrar, resaltadas con ícono y texto) e
// históricas (`?tab=closed`). Abrir una inversión saca el dinero de la liquidez neta
// (Fase 10b) y lo pasa a "a plazo" (patrimonio total). Devengado e ISR son estimados.
// ─────────────────────────────────────────────────────────────────────────

export type InvestmentsTab = 'active' | 'closed' | 'brokers' | 'properties';
// Fase 10a-2: `?tab=properties` = sección "Inmuebles"; Fase 10b: `?tab=brokers` = "Bolsa".
export function parseInvestmentsSearch(raw: Record<string, unknown>): { tab?: 'closed' | 'brokers' | 'properties'; dividend?: string } {
  const tab = raw.tab === 'closed' || raw.tab === 'brokers' || raw.tab === 'properties' ? raw.tab : undefined;
  // Fase 10b-1: `dividend` = clave de un dividendo esperado (alerta del panel) → abre su confirmación.
  const dividend = tab === 'brokers' && typeof raw.dividend === 'string' && EXPECTED_KEY.test(raw.dividend) ? raw.dividend : undefined;
  return { ...(tab ? { tab } : {}), ...(dividend ? { dividend } : {}) };
}

export type InvestmentAction = 'edit' | 'maturity' | 'withdrawal' | 'reinvest' | 'delete';

/** Diálogos de las acciones de una inversión (lista y detalle). */
export function useInvestmentDialogs(onNotice: (m: string) => void) {
  const [state, setState] = useState<{ action: InvestmentAction; inv: TermInvestment } | null>(null);
  const close = () => setState(null);
  const closeMode: CloseMode = { kind: state?.action === 'withdrawal' ? 'withdrawal' : 'maturity', reinvest: state?.action === 'reinvest' };
  const closing = state && (state.action === 'maturity' || state.action === 'withdrawal' || state.action === 'reinvest') ? state.inv : null;
  return {
    open: (action: InvestmentAction, inv: TermInvestment) => setState({ action, inv }),
    dialogs: (
      <>
        <InvestmentFormDialog open={state?.action === 'edit'} investment={state?.action === 'edit' ? state.inv : undefined} onOpenChange={(o) => !o && close()} onSaved={onNotice} />
        <CloseInvestmentDialog investment={closing} mode={closeMode} onOpenChange={(o) => !o && close()} onSaved={onNotice} />
        <DeleteInvestmentDialog investment={state?.action === 'delete' ? state.inv : null} onOpenChange={(o) => !o && close()} onDeleted={onNotice} />
      </>
    ),
  };
}

export function InvestmentActions({ t, onAction, compact = false }: { t: TermInvestment; onAction: (a: InvestmentAction) => void; compact?: boolean }) {
  if (t.status !== 'active') return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {t.overdue || t.days_to_maturity <= 0 ? (
        <Button size="sm" onClick={() => onAction('maturity')}>
          Registrar vencimiento
        </Button>
      ) : (
        !compact && (
          <Button size="sm" variant="outline" onClick={() => onAction('withdrawal')}>
            Retiro anticipado
          </Button>
        )
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="size-9" aria-label={`Más acciones de ${t.institution}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onAction('reinvest')}>Reinvertir</DropdownMenuItem>
          {!(t.overdue || t.days_to_maturity <= 0) && <DropdownMenuItem onSelect={() => onAction('withdrawal')}>Retiro anticipado</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => onAction('edit')}>Editar</DropdownMenuItem>
          {!t.has_movements && (
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete')}>
              Borrar
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Vencimiento: "Vence el …" o resaltado (ícono + texto) si ya pasó sin registrar. */
export function MaturityText({ t }: { t: TermInvestment }) {
  if (t.overdue) {
    return (
      <span className="flex items-center gap-1.5 font-medium text-foreground">
        <CircleAlert className="size-4 text-warning" aria-hidden="true" />
        <span>
          Venció el <span className="num">{dmy(t.maturity_date)}</span>: registra lo que llegó
        </span>
      </span>
    );
  }
  if (t.days_to_maturity === 0) {
    return (
      <span className="flex items-center gap-1.5 font-medium">
        <CalendarClock className="size-4 text-primary" aria-hidden="true" />
        Vence hoy
      </span>
    );
  }
  return (
    <span>
      Vence el <span className="num">{dmy(t.maturity_date)}</span> (en {t.days_to_maturity} {t.days_to_maturity === 1 ? 'día' : 'días'})
    </span>
  );
}

/** Resultado de una cerrada: flecha + signo + texto (nunca solo color). */
export function ResultText({ t, fmt }: { t: TermInvestment; fmt: Formatters }) {
  if (t.result === null) return null;
  const r = Number(t.result);
  const Icon = r < 0 ? TrendingDown : TrendingUp;
  return (
    <span className={r < 0 ? 'flex items-center gap-1 text-negative' : 'flex items-center gap-1 text-positive'}>
      <Icon className="size-4" aria-hidden="true" />
      {r < 0 ? 'Pérdida' : 'Rendimiento'} <span className="num">{fmt.signedMoney(r)}</span>
    </span>
  );
}

export function InvestmentsPage({ tab = 'active', dividend, onDividendHandled }: { tab?: InvestmentsTab; dividend?: string; onDividendHandled?: () => void }) {
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const exporter = useMutation({ mutationFn: investmentsApi.exportList, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  const q = useQuery(investmentsQuery('all'));
  const dialogs = useInvestmentDialogs(setNotice);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title="Inversiones"
          description={
            tab === 'properties'
              ? 'Tus inmuebles: valor por avalúo, crédito vinculado, rentas y gastos. Su valor entra a tu patrimonio total, no a la liquidez neta.'
              : tab === 'brokers'
                ? 'Tus casas de bolsa: efectivo, acciones, ETFs y FIBRAs a costo promedio. Comprar o vender no cambia tu liquidez neta; depositar y retirar sí.'
                : 'Lo que tienes invertido a plazo. Abrir una inversión saca el dinero de tu liquidez neta (sigue en tu patrimonio total); al vencer se registra lo que realmente llegó.'
          }
        />
        <div className={tab === 'properties' || tab === 'brokers' ? 'hidden' : 'flex flex-wrap items-center gap-2'}>
          <Button size="lg" className="h-10" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            Nueva inversión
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

      <nav aria-label="Estado de las inversiones" className="flex gap-1 border-b border-border">
        {(
          [
            ['active', 'Activas', {}],
            ['closed', 'Históricas', { tab: 'closed' as const }],
            ['brokers', 'Bolsa', { tab: 'brokers' as const }],
            ['properties', 'Inmuebles', { tab: 'properties' as const }],
          ] as const
        ).map(([key, label, search]) => (
          <Link
            key={key}
            to="/investments"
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
      {exporter.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(exporter.error)}
        </p>
      )}

      {tab === 'properties' ? (
        <PropertiesSection />
      ) : tab === 'brokers' ? (
        <BrokersSection dividend={dividend} onDividendHandled={onDividendHandled} />
      ) : q.isPending ? (
        <Block title="Inversiones">
          <LoadingRows rows={3} label="Cargando inversiones" />
        </Block>
      ) : q.isError ? (
        <Block title="Inversiones">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : tab === 'closed' ? (
        <ClosedList items={q.data.items.filter((i) => i.status !== 'active')} />
      ) : (
        <>
          <Totals data={q.data} />
          <ActiveList items={q.data.items.filter((i) => i.status === 'active')} onAction={dialogs.open} />
        </>
      )}

      <InvestmentFormDialog open={creating} onOpenChange={setCreating} onSaved={setNotice} />
      {dialogs.dialogs}
    </div>
  );
}

function Totals({ data }: { data: TermInvestmentsResponse }) {
  const fmt = useFormatters();
  return (
    <Block title="Resumen">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Invertido a plazo</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(data.totals.term)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Devengado neto (estimado)</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(data.totals.accrued_net_estimate)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Activas</dt>
          <dd className="num text-2xl font-semibold text-foreground">{data.totals.active_count}</dd>
        </div>
        {data.totals.overdue_count > 0 && (
          <div className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
              <CircleAlert className="size-4 text-warning" aria-hidden="true" />
              Vencidas por registrar
            </dt>
            <dd className="num text-2xl font-semibold text-foreground">{data.totals.overdue_count}</dd>
          </div>
        )}
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">
        Lo invertido a plazo entra a tu patrimonio total (no a tu liquidez neta); el devengado es un estimado y no se suma hasta que llega.
      </p>
    </Block>
  );
}

function ActiveList({ items, onAction }: { items: TermInvestment[]; onAction: (a: InvestmentAction, t: TermInvestment) => void }) {
  const fmt = useFormatters();
  return (
    <Block title={`Activas (${items.length})`}>
      {items.length === 0 ? (
        <EmptyState>No tienes inversiones a plazo. Registra un CETES, un pagaré o un plazo fijo con «Nueva inversión».</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label="Inversiones activas">
          {items.map((t) => {
            const pct = termProgress(t);
            return (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
                <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to="/investments/$investmentId" params={{ investmentId: t.id }} className="text-base font-semibold text-link hover:underline">
                      {t.institution}
                      {t.name ? ` · ${t.name}` : ''}
                    </Link>
                    <Badge variant="outline">{termTypeLabel(t.type)}</Badge>
                    <span className="num text-[0.8125rem] text-muted-foreground">
                      {Number(t.annual_rate).toFixed(2)} % · base {t.day_basis}
                    </span>
                  </div>
                  <div role="img" aria-label={`Plazo transcurrido: ${pct} %`} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="num text-sm text-foreground">
                    {fmt.money(t.amount)} · devengado neto {fmt.money(t.estimate.accrued_net)} (est.) · al vencer {fmt.money(t.estimate.expected_total)} (est.)
                  </p>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    <MaturityText t={t} />
                  </p>
                </div>
                <InvestmentActions t={t} onAction={(a) => onAction(a, t)} />
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

function ClosedList({ items }: { items: TermInvestment[] }) {
  const fmt = useFormatters();
  return (
    <Block title={`Históricas (${items.length})`}>
      {items.length === 0 ? (
        <EmptyState>Aún no has registrado vencimientos ni retiros.</EmptyState>
      ) : (
        <ul className="divide-y divide-border text-sm" aria-label="Inversiones cerradas">
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col gap-0.5">
                <Link to="/investments/$investmentId" params={{ investmentId: t.id }} className="font-medium text-link hover:underline">
                  {t.institution}
                  {t.name ? ` · ${t.name}` : ''}
                </Link>
                <span className="num text-[0.8125rem] text-muted-foreground">
                  {termStatusLabel(t.status)} el {t.closed_at ? dmy(t.closed_at) : '—'} · invertido {fmt.money(t.amount)} · recibido {fmt.money(t.received_amount ?? '0')}
                  {t.renewed_to_id ? ' · reinvertida' : ''}
                </span>
              </span>
              <ResultText t={t} fmt={fmt} />
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
