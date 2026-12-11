import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { HandCoins, Pause, Pencil, Play, Plus, Trash2, Building2 } from 'lucide-react';
import type { RecurringTemplate } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { PageHeader } from '@/components/layout/PageHeader';
import { recurringApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { afterOperation, recurringDetailQuery, recurringTemplatesQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { PendingOccurrences } from './PendingOccurrences';
import { SuggestionsSection } from './SuggestionsSection';
import { TemplateFormDialog } from './TemplateFormDialog';
import { KIND_LABELS, OCCURRENCE_STATUS_LABELS, ruleText, sourceText } from './labels';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — página Recurrentes (Planificación): por confirmar, plantillas
// (crear, editar, pausar/reanudar, eliminar) y detalle con historial y, en las
// de monto variable, último, promedio de los últimos 6, mínimo y máximo.
// ─────────────────────────────────────────────────────────────────────────

function StatusBadge({ t }: { t: RecurringTemplate }) {
  if (t.status === 'paused') {
    return (
      <span className="inline-flex flex-col">
        <span className="w-fit rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">Pausada</span>
        {t.paused_reason && <span className="mt-0.5 text-xs text-warning">{t.paused_reason}</span>}
      </span>
    );
  }
  return <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">Activa</span>;
}

export function RecurringPage() {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const q = useQuery(recurringTemplatesQuery());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringTemplate | undefined>();
  const [detailId, setDetailId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<RecurringTemplate | null>(null);
  const [notice, setNotice] = useState('');

  const toggle = useMutation({
    mutationFn: (t: RecurringTemplate) => (t.status === 'active' ? recurringApi.pause(t.id) : recurringApi.resume(t.id)),
    onSuccess: async (t) => {
      await afterOperation(qc);
      setNotice(t.status === 'active' ? `Reanudada: ${t.description}` : `Pausada: ${t.description}`);
    },
  });
  const remove = useMutation({
    mutationFn: (t: RecurringTemplate) => recurringApi.remove(t.id),
    onSuccess: async (r) => {
      await afterOperation(qc);
      setRemoving(null);
      setNotice(r.message);
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Recurrentes" description="Renta, servicios, suscripciones y nómina: se registran solos o te piden confirmación." />
        <Button
          size="lg"
          className="h-10"
          onClick={() => {
            setEditing(undefined);
            setFormOpen(true);
          }}
        >
          <Plus aria-hidden="true" />
          Nueva plantilla
        </Button>
      </div>

      <PendingOccurrences />

      <SuggestionsSection onNotice={setNotice} />

      <Block title="Plantillas">
        {toggle.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(toggle.error)}
          </p>
        )}
        {q.isPending ? (
          <LoadingRows rows={4} label="Cargando plantillas" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.length === 0 ? (
          <EmptyState>Aún no hay plantillas. Crea la primera con "Nueva plantilla".</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <caption className="sr-only">Plantillas recurrentes</caption>
              <thead>
                <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground uppercase">
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Descripción</th>
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Cuenta / tarjeta</th>
                  <th scope="col" className="px-2 pb-2.5 text-right font-semibold">Monto</th>
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Frecuencia</th>
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Próxima</th>
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Modo</th>
                  <th scope="col" className="px-2 pb-2.5 font-semibold">Estado</th>
                  <th scope="col" className="px-2 pb-2.5 text-right font-semibold"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((t) => (
                  <tr key={t.id} className="border-t border-border align-middle">
                    <td className="px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => setDetailId(t.id)}
                        className="inline-flex min-h-6 cursor-pointer items-center text-left font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {t.description}
                        <span className="sr-only">, ver detalle</span>
                      </button>
                      <span className="block text-xs text-muted-foreground">
                        {t.rental ? 'Renta' : labelOf(KIND_LABELS, t.kind, 'Movimiento')}
                        {t.category ? ` · ${categoryLabel(t.category)}` : ''}
                        {t.pending_count ? ` · ${t.pending_count} por confirmar` : ''}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-muted-foreground">{sourceText(t)}</td>
                    <td className="num px-2 py-2.5 text-right font-semibold">{t.amount ? fmt.money(t.amount) : <span className="font-normal text-muted-foreground">Variable</span>}</td>
                    <td className="px-2 py-2.5 text-muted-foreground">{ruleText(t)}</td>
                    <td className="num px-2 py-2.5">{t.next_dates[0] ? dmy(t.next_dates[0]) : '—'}</td>
                    <td className="px-2 py-2.5 text-muted-foreground">{t.mode === 'auto' ? 'Automático' : 'Pide confirmación'}</td>
                    <td className="px-2 py-2.5"><StatusBadge t={t} /></td>
                    <td className="px-2 py-2.5">
                      <div className="flex justify-end gap-1">
                        {t.kind === 'loan_payment' && t.loan ? (
                          // Fase 9-1: el pago de un préstamo sigue su tabla; se gestiona desde Préstamos.
                          <Button variant="ghost" size="icon" asChild>
                            <Link to="/loans/$loanId" params={{ loanId: t.loan.id }} aria-label={`Ver el préstamo de ${t.loan.name}`}>
                              <HandCoins aria-hidden="true" />
                            </Link>
                          </Button>
                        ) : t.rental ? (
                          // Fase 10a-2: la renta se gestiona desde el contrato del inmueble.
                          <Button variant="ghost" size="icon" asChild>
                            <Link to="/investments/properties/$propertyId" params={{ propertyId: t.rental.id }} aria-label={`Ver el inmueble ${t.rental.name}`}>
                              <Building2 aria-hidden="true" />
                            </Link>
                          </Button>
                        ) : (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Editar ${t.description}`}
                          onClick={() => {
                            setEditing(t);
                            setFormOpen(true);
                          }}
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${t.status === 'active' ? 'Pausar' : 'Reanudar'} ${t.description}`}
                          aria-disabled={toggle.isPending || undefined}
                          onClick={() => {
                            if (!toggle.isPending) toggle.mutate(t);
                          }}
                        >
                          {t.status === 'active' ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                        </Button>
                        {t.kind !== 'loan_payment' && !t.rental && (
                          <Button variant="ghost" size="icon" aria-label={`Eliminar ${t.description}`} onClick={() => setRemoving(t)}>
                            <Trash2 aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Block>

      <p className="sr-only" role="status">
        {notice}
      </p>

      <TemplateFormDialog open={formOpen} onOpenChange={setFormOpen} template={editing} onSaved={setNotice} />
      <TemplateDetailSheet id={detailId} onClose={() => setDetailId(null)} fmt={fmt} />

      <AlertDialog
        open={removing !== null}
        onOpenChange={(o) => {
          if (!o && !remove.isPending) {
            setRemoving(null);
            remove.reset();
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar "{removing?.description}"?</AlertDialogTitle>
            <AlertDialogDescription>
              No se crearán más fechas. Los movimientos ya registrados se conservan; sus fechas por confirmar se omiten.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage(remove.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              aria-disabled={remove.isPending || undefined}
              onClick={() => {
                if (removing && !remove.isPending) remove.mutate(removing);
              }}
            >
              {remove.isPending ? 'Eliminando…' : 'Eliminar'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── Detalle: configuración, próximas fechas, historial y estadísticas (variables) ──
function TemplateDetailSheet({ id, onClose, fmt }: { id: string | null; onClose: () => void; fmt: Formatters }) {
  const q = useQuery({ ...recurringDetailQuery(id ?? ''), enabled: id !== null });
  const t = q.data;
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t?.description ?? 'Plantilla'}</SheetTitle>
          <SheetDescription>{t ? `${labelOf(KIND_LABELS, t.kind, 'Movimiento')} · ${sourceText(t)}` : 'Cargando…'}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-5 px-4 pb-6">
          {q.isPending ? (
            <LoadingRows rows={4} label="Cargando detalle" />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : t ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Monto</dt>
                <dd className="num text-right font-medium">{t.amount ? fmt.money(t.amount) : 'Variable'}</dd>
                <dt className="text-muted-foreground">Frecuencia</dt>
                <dd className="text-right font-medium">{ruleText(t)}</dd>
                <dt className="text-muted-foreground">Modo</dt>
                <dd className="text-right font-medium">{t.mode === 'auto' ? 'Registrar automáticamente' : 'Pedir confirmación'}</dd>
                {t.category && (
                  <>
                    <dt className="text-muted-foreground">Categoría</dt>
                    <dd className="text-right font-medium">{categoryLabel(t.category)}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">Próximas fechas</dt>
                <dd className="num text-right font-medium">{t.next_dates.length ? t.next_dates.map(dmy).join(' · ') : '—'}</dd>
              </dl>

              {t.amount === null && (
                <section aria-label="Montos del servicio" className="grid gap-2">
                  <h3 className="text-sm font-semibold">Montos registrados</h3>
                  {t.variable_stats ? (
                    <dl className="grid grid-cols-4 gap-2 text-center">
                      {(
                        [
                          ['Último', t.variable_stats.last],
                          [`Promedio (${Math.min(t.variable_stats.count, 6)})`, t.variable_stats.avg_last_6],
                          ['Mínimo', t.variable_stats.min],
                          ['Máximo', t.variable_stats.max],
                        ] as const
                      ).map(([label, v]) => (
                        <div key={label} className="rounded-lg border border-border px-2 py-2">
                          <dt className="text-xs text-muted-foreground">{label}</dt>
                          <dd className="num text-sm font-semibold">{fmt.money(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-sm text-muted-foreground">Aún no hay montos registrados.</p>
                  )}
                </section>
              )}

              <section aria-label="Historial" className="grid gap-2">
                <h3 className="text-sm font-semibold">Historial</h3>
                {t.occurrences.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin fechas todavía.</p>
                ) : (
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">Historial de fechas de {t.description}</caption>
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground">
                        <th scope="col" className="py-1.5 font-semibold">FECHA</th>
                        <th scope="col" className="py-1.5 font-semibold">ESTADO</th>
                        <th scope="col" className="py-1.5 text-right font-semibold">MONTO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.occurrences.map((o) => (
                        <tr key={o.id} className="border-t border-border">
                          <td className="num py-1.5">{dmy(o.due_date)}</td>
                          <td className="py-1.5">
                            {labelOf(OCCURRENCE_STATUS_LABELS, o.status)}
                            {o.failure && <span className="block text-xs text-warning">{o.failure.message}</span>}
                            {(o.status === 'confirmada' || o.status === 'registrada_auto') && !o.movement && (
                              <span className="block text-xs text-muted-foreground">Movimiento eliminado</span>
                            )}
                          </td>
                          <td className="num py-1.5 text-right">
                            {o.amount ? (
                              o.movement_date ? (
                                <Link
                                  to="/movements"
                                  search={{ range: 'custom', from: o.movement_date, to: o.movement_date, q: t.description.slice(0, 100) }}
                                  className="text-link underline-offset-4 hover:underline"
                                >
                                  {fmt.money(o.amount)}
                                </Link>
                              ) : (
                                fmt.money(o.amount)
                              )
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
