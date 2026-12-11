import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, MoreHorizontal, Plus, TriangleAlert } from 'lucide-react';
import type { Plan, PlansResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { plansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, dmyInstant } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { afterOperation, plansQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { TemplateFormDialog } from '@/features/recurring/TemplateFormDialog';
import { CompletePlanDialog, ContributionDialog, PlanFormDialog } from './PlanDialogs';
import { PlanDetailSheet } from './PlanDetailSheet';
import { kindLabel, statusLabel, suggestionText } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — página "Metas" (Planificación). Arriba "Disponible sin
// comprometer"; la lista de metas activas por prioridad (↑ ↓) con avance,
// aportación sugerida y acciones; las cerradas, plegadas. Todo es virtual.
// ─────────────────────────────────────────────────────────────────────────

type Dialog =
  | { type: 'form'; plan?: Plan }
  | { type: 'contribute'; plan: Plan; mode: 'add' | 'withdraw' }
  | { type: 'complete'; plan: Plan }
  | { type: 'schedule'; plan: Plan }
  | null;

export function PlansPage() {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const q = useQuery(plansQuery());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const close = () => setDialog(null);

  const op = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: async () => afterOperation(qc),
    onError: (e) => setNotice(errorMessage(e)),
  });
  const exporter = useMutation({ mutationFn: plansApi.export, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });

  const active = q.data?.items.filter((p) => p.status === 'active') ?? [];
  const closed = q.data?.items.filter((p) => p.status !== 'active') ?? [];
  const move = (i: number, dir: -1 | 1) => {
    const ids = active.map((p) => p.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length || op.isPending) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    op.mutate(() => plansApi.reorder(ids));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Metas y compras" description="Aparta dinero para lo que quieres sin moverlo de tus cuentas, y compara contado contra meses sin intereses." />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="lg" className="h-10" onClick={() => setDialog({ type: 'form' })}>
            <Plus aria-hidden="true" />
            Nueva meta
          </Button>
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
        </div>
      </div>
      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      {q.isPending ? (
        <Block title="Metas">
          <LoadingRows rows={4} label="Cargando metas" />
        </Block>
      ) : q.isError ? (
        <Block title="Metas">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <AvailableUncommitted data={q.data} fmt={fmt} />
          <Block title={`Activas (${active.length})`}>
            {active.length === 0 ? (
              <EmptyState>Aún no tienes metas. Crea una para empezar a apartar.</EmptyState>
            ) : (
              <ol className="divide-y divide-border" aria-label="Metas activas por prioridad">
                {active.map((p, i) => (
                  <li key={p.id} className="flex flex-wrap items-start gap-4 py-4">
                    <div className="flex flex-col gap-1" aria-label={`Prioridad ${i + 1}`}>
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Subir ${p.name}`} aria-disabled={i === 0 || undefined} onClick={() => move(i, -1)}>
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Bajar ${p.name}`} aria-disabled={i === active.length - 1 || undefined} onClick={() => move(i, 1)}>
                        <ArrowDown aria-hidden="true" />
                      </Button>
                    </div>
                    <PlanRow p={p} fmt={fmt} onOpen={() => setDetail(p.id)} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => setDialog({ type: 'contribute', plan: p, mode: 'add' })}>
                        Aportar
                      </Button>
                      <Button size="sm" variant="outline" aria-disabled={Number(p.saved) <= 0 || undefined} onClick={() => Number(p.saved) > 0 && setDialog({ type: 'contribute', plan: p, mode: 'withdraw' })}>
                        Retirar
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon" variant="ghost" className="size-9" aria-label={`Más acciones de ${p.name}`}>
                            <MoreHorizontal aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setDialog({ type: 'schedule', plan: p })}>Programar aportación</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setDialog({ type: 'form', plan: p })}>Editar</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setDialog({ type: 'complete', plan: p })}>
                            {p.kind === 'purchase' ? 'Cerrar compra' : 'Marcar cumplida'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => op.mutate(() => plansApi.cancel(p.id))}>Cancelar meta</DropdownMenuItem>
                          {p.contributions_count === 0 && (
                            <DropdownMenuItem variant="destructive" onSelect={() => op.mutate(() => plansApi.remove(p.id))}>
                              Eliminar
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Block>
          {closed.length > 0 && (
            <details className="rounded-card border border-border bg-card px-6 py-4">
              <summary className="cursor-pointer font-semibold">Cerradas ({closed.length})</summary>
              <ul className="mt-3 divide-y divide-border text-sm" aria-label="Metas cerradas">
                {closed.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <button type="button" className="text-left font-medium text-foreground hover:text-link hover:underline" onClick={() => setDetail(p.id)}>
                      {p.name}
                    </button>
                    <span className="text-muted-foreground">
                      {kindLabel(p.kind)} · {statusLabel(p.status)} el <span className="num">{dmyInstant(p.completed_at ?? p.cancelled_at ?? p.created_at)}</span>
                      {p.movement ? ` · ${p.movement.description} (${fmt.money(p.movement.amount)})` : ''}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => op.mutate(() => plansApi.reactivate(p.id))}>
                      Reactivar
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <PlanFormDialog open={dialog?.type === 'form'} onOpenChange={(o) => !o && close()} plan={dialog?.type === 'form' ? dialog.plan : undefined} onSaved={setNotice} />
      <ContributionDialog
        plan={dialog?.type === 'contribute' ? dialog.plan : null}
        mode={dialog?.type === 'contribute' ? dialog.mode : 'add'}
        onOpenChange={(o) => !o && close()}
        onSaved={setNotice}
      />
      <CompletePlanDialog plan={dialog?.type === 'complete' ? dialog.plan : null} onOpenChange={(o) => !o && close()} onSaved={setNotice} />
      <TemplateFormDialog
        open={dialog?.type === 'schedule'}
        onOpenChange={(o) => !o && close()}
        initial={
          dialog?.type === 'schedule'
            ? {
                kind: 'plan_contribution',
                plan_id: dialog.plan.id,
                description: `Aportación: ${dialog.plan.name}`.slice(0, 255),
                amount: dialog.plan.suggestion.monthly ? String(Number(dialog.plan.suggestion.monthly)) : '',
              }
            : undefined
        }
        onSaved={setNotice}
      />
      <PlanDetailSheet planId={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </div>
  );
}

function PlanRow({ p, fmt, onOpen }: { p: Plan; fmt: Formatters; onOpen: () => void }) {
  const overdue = p.suggestion.pace === 'overdue';
  return (
    <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onOpen} className="text-base font-semibold text-foreground underline-offset-4 hover:text-link hover:underline">
          {p.name}
        </button>
        <Badge variant="outline">{kindLabel(p.kind)}</Badge>
        {p.target_date && <span className="num text-[0.8125rem] text-muted-foreground">para el {dmy(p.target_date)}</span>}
        {overdue && (
          <span className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-warning">
            <TriangleAlert className="size-3.5" aria-hidden="true" /> Atrasada
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label={`Apartado ${fmt.money(p.saved)} de ${fmt.money(p.target_amount)} (${p.pct} %)`}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, p.pct)}%` }} />
      </div>
      <p className="num text-sm text-foreground">
        {fmt.money(p.saved)} de {fmt.money(p.target_amount)} · {p.pct} % · faltan {fmt.money(p.remaining)}
      </p>
      <p className="text-[0.8125rem] text-muted-foreground">{suggestionText(p, fmt)}</p>
    </div>
  );
}

export function AvailableUncommitted({ data, fmt, compact = false }: { data: PlansResponse; fmt: Formatters; compact?: boolean }) {
  const s = data.summary;
  const negative = Number(s.available_uncommitted) < 0;
  return (
    <Block title="Disponible sin comprometer">
      <div className={compact ? 'flex flex-col gap-1' : 'flex flex-wrap items-end gap-x-10 gap-y-3'}>
        <div className="flex flex-col gap-0.5">
          <span className="text-[0.8125rem] text-muted-foreground">Disponible</span>
          <span className={`num text-2xl font-semibold ${negative ? 'text-negative' : 'text-foreground'}`}>{fmt.money(s.available_uncommitted)}</span>
        </div>
        <p className="num text-sm text-muted-foreground">
          Saldo de débito {fmt.money(s.debit_balance)} − apartado en metas activas {fmt.money(s.reserved)}
        </p>
      </div>
      {s.overcommitted && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          Tus metas apartan más de lo que hay en tus cuentas de débito. Revisa los montos o las prioridades.
        </p>
      )}
    </Block>
  );
}
