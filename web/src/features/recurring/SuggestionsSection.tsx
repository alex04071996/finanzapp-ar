import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Sparkles, X } from 'lucide-react';
import type { RecurringSuggestion } from '@finanzapp/contracts';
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
import { recurringApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, dmyInstant } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { afterOperation, recurringSuggestionsQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { TemplateFormDialog } from './TemplateFormDialog';
import { FREQUENCY_LABELS, formFromRequest, type TemplateFormState } from './labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-3 — Recurrentes → Sugerencias: lo que se repite en tus últimos 6 meses (misma
// descripción y cuenta o tarjeta, ≥ 3 veces, montos ±10 %, semanal/quincenal/mensual).
// Nada se crea solo: «Crear recurrente» abre el formulario prellenado y tú guardas;
// «Descartar» la quita para siempre. «Buscar ahora» corre la detección (también a las 03:45).
// ─────────────────────────────────────────────────────────────────────────

const ownerOf = (s: RecurringSuggestion) => (s.card ? `${s.card.name} · tarjeta` : (s.account?.name ?? '—'));

export function SuggestionsSection({ onNotice }: { onNotice: (message: string) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const q = useQuery(recurringSuggestionsQuery());
  const [prefill, setPrefill] = useState<Partial<TemplateFormState> | null>(null);
  const [dismissing, setDismissing] = useState<RecurringSuggestion | null>(null);
  const [scanNote, setScanNote] = useState('');

  const scan = useMutation({
    mutationFn: () => recurringApi.scanSuggestions(),
    onSuccess: async (r) => {
      qc.setQueryData(recurringSuggestionsQuery().queryKey, { suggestions: r.suggestions, last_scan_at: r.last_scan_at });
      setScanNote(r.new_count === 0 ? 'Sin sugerencias nuevas.' : r.new_count === 1 ? '1 sugerencia nueva.' : `${r.new_count} sugerencias nuevas.`);
      await afterOperation(qc); // alerta agrupada nueva, si la hubo
    },
  });
  const accept = useMutation({
    mutationFn: (s: RecurringSuggestion) => recurringApi.suggestionTemplate(s.id),
    onSuccess: (r) => setPrefill(formFromRequest(r.template)),
  });
  const dismiss = useMutation({
    mutationFn: (s: RecurringSuggestion) => recurringApi.dismissSuggestion(s.id),
    onSuccess: async () => {
      setDismissing(null);
      onNotice('Sugerencia descartada: no volverá a aparecer.');
      await afterOperation(qc);
    },
  });

  const items = q.data?.suggestions ?? [];
  const busy = scan.isPending;

  return (
    <Block
      title="Sugerencias"
      action={
        <div className="flex flex-wrap items-center gap-3">
          {q.data?.last_scan_at && (
            <span className="text-xs text-muted-foreground">Última búsqueda: {dmyInstant(q.data.last_scan_at)}</span>
          )}
          <Button
            variant="outline"
            className="h-10"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) {
                setScanNote('');
                scan.mutate();
              }
            }}
          >
            <Search aria-hidden="true" />
            {busy ? 'Buscando…' : 'Buscar ahora'}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-muted-foreground">
        Cargos e ingresos que se repiten en tus últimos 6 meses. Nada se crea solo: revisa y guarda el formulario.
      </p>
      {scanNote && (
        <p role="status" className="text-sm text-foreground">
          {scanNote}
        </p>
      )}
      {(scan.isError || accept.isError) && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage(scan.error ?? accept.error)}
        </p>
      )}
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando sugerencias" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState>Sin sugerencias por ahora. Se buscan cada noche; también puedes buscar ahora.</EmptyState>
      ) : (
        <ul aria-label="Sugerencias de recurrentes" className="flex flex-col divide-y divide-border">
          {items.map((s) => (
            <li key={s.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div className="flex min-w-0 items-start gap-3">
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-(--link)" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{s.description}</p>
                    <p className="text-sm text-muted-foreground">
                      {ownerOf(s)} · {s.direction === 'income' ? 'Ingreso' : 'Gasto'}
                      {s.category ? ` · ${categoryLabel(s.category)}` : ''}
                    </p>
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-x-6 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Monto</dt>
                    <dd className="num font-semibold text-foreground">{fmt.money(s.amount)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Frecuencia</dt>
                    <dd className="text-foreground">{FREQUENCY_LABELS[s.frequency]}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Próxima</dt>
                    <dd className="num text-foreground">{dmy(s.next_date)}</dd>
                  </div>
                </dl>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <details className="min-w-0 text-sm">
                  <summary className="cursor-pointer rounded-md py-1 text-link">Apariciones ({s.occurrences.length})</summary>
                  <ul className="mt-2 flex flex-col gap-1" aria-label={`Apariciones de ${s.description}`}>
                    {s.occurrences.map((o) => (
                      <li key={o.id} className="flex gap-4 text-muted-foreground">
                        <span className="num w-24 shrink-0">{dmy(o.date)}</span>
                        <span className="num w-24 shrink-0 text-right text-foreground">{fmt.money(o.amount)}</span>
                        <span className="truncate">{o.description}</span>
                      </li>
                    ))}
                  </ul>
                </details>
                <div className="flex gap-2">
                  <Button variant="ghost" className="h-10" onClick={() => setDismissing(s)}>
                    <X aria-hidden="true" />
                    Descartar
                  </Button>
                  <Button
                    className="h-10"
                    aria-disabled={accept.isPending || undefined}
                    onClick={() => {
                      if (!accept.isPending) accept.mutate(s);
                    }}
                  >
                    Crear recurrente
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <TemplateFormDialog
        open={prefill !== null}
        onOpenChange={(o) => {
          if (!o) setPrefill(null);
        }}
        initial={prefill ?? undefined}
        onSaved={(m) => {
          setPrefill(null);
          onNotice(m);
          void afterOperation(qc); // la sugerencia ya coincide con la plantilla: deja de salir
        }}
      />

      <AlertDialog
        open={dismissing !== null}
        onOpenChange={(o) => {
          if (!dismiss.isPending && !o) {
            setDismissing(null);
            dismiss.reset();
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Descartar esta sugerencia?</AlertDialogTitle>
            <AlertDialogDescription>
              {dismissing ? `${dismissing.description} · ${ownerOf(dismissing)} · ${FREQUENCY_LABELS[dismissing.frequency].toLowerCase()}. ` : ''}
              No volverá a aparecer, aunque se siga repitiendo. Siempre puedes crear la plantilla a mano.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dismiss.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage(dismiss.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel aria-disabled={dismiss.isPending || undefined}>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              aria-disabled={dismiss.isPending || undefined}
              onClick={() => {
                if (dismissing && !dismiss.isPending) dismiss.mutate(dismissing);
              }}
            >
              {dismiss.isPending ? 'Descartando…' : 'Descartar'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Block>
  );
}
