import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle } from 'lucide-react';
import type { PendingOccurrence } from '@finanzapp/contracts';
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
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation, recurringPendingQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { ConfirmOccurrenceDialog } from './ConfirmOccurrenceDialog';
import { sourceText } from './labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — "Por confirmar": en la página Recurrentes (todas) y como bloque
// del Resumen (las 5 más antiguas, solo si hay). Confirmar abre el diálogo;
// omitir pide confirmación en línea (no registra nada).
// ─────────────────────────────────────────────────────────────────────────

export function PendingOccurrences({ limit, compact = false }: { limit?: number; compact?: boolean }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const q = useQuery(recurringPendingQuery());
  const [confirming, setConfirming] = useState<PendingOccurrence | null>(null);
  const [notice, setNotice] = useState('');
  const [skipping, setSkipping] = useState<PendingOccurrence | null>(null);
  const skip = useMutation({
    mutationFn: (o: PendingOccurrence) => recurringApi.skip(o.template_id, o.due_date),
    onSuccess: async (_r, o) => {
      await afterOperation(qc);
      setSkipping(null);
      setNotice(`Omitido: ${o.template.description} del ${dmy(o.due_date)}`);
    },
  });

  const items = q.data?.items ?? [];
  // En el Resumen el bloque solo aparece si hay pendientes.
  if (compact && (q.isPending || q.isError || items.length === 0)) return null;
  const shown = limit ? items.slice(0, limit) : items;

  const body = q.isPending ? (
    <LoadingRows rows={2} label="Cargando por confirmar" />
  ) : q.isError ? (
    <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  ) : items.length === 0 ? (
    <EmptyState>Nada por confirmar.</EmptyState>
  ) : (
    <ul className="flex flex-col" aria-label="Ocurrencias por confirmar">
      {shown.map((o) => (
        <li key={o.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border py-2.5 first:border-t-0">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{o.template.description}</p>
            <p className="text-[0.8125rem] text-muted-foreground">
              <span className="num">{dmy(o.due_date)}</span> · {sourceText(o.template)}
            </p>
            {o.failure && (
              <p className="mt-0.5 flex items-start gap-1 text-[0.8125rem] text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                No se registró solo: {o.failure.message}
              </p>
            )}
          </div>
          <span className="num text-sm font-semibold text-foreground">
            {o.template.amount ? fmt.money(o.template.amount) : <span className="font-normal text-muted-foreground">Variable</span>}
          </span>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setConfirming(o)}>
              Confirmar
            </Button>
            {!compact && o.template.kind !== 'loan_payment' && (
              <Button size="sm" variant="outline" onClick={() => setSkipping(o)}>
                Omitir
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <Block
      title={`Por confirmar${items.length ? ` (${items.length})` : ''}`}
      action={
        compact ? (
          <Link to="/recurring" className="text-sm font-medium text-link underline-offset-4 hover:underline">
            Ver todos
          </Link>
        ) : undefined
      }
    >
      {body}
      <AlertDialog
        open={skipping !== null}
        onOpenChange={(open) => {
          if (!open && !skip.isPending) {
            setSkipping(null);
            skip.reset();
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Omitir esta fecha?</AlertDialogTitle>
            <AlertDialogDescription>
              {skipping ? `"${skipping.template.description}" del ${dmy(skipping.due_date)} no se registrará. ` : ''}
              La plantilla sigue activa para las próximas fechas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {skip.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage(skip.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={skip.isPending}>Cancelar</AlertDialogCancel>
            <Button
              className="aria-disabled:opacity-70"
              aria-disabled={skip.isPending || undefined}
              onClick={() => {
                if (skipping && !skip.isPending) skip.mutate(skipping);
              }}
            >
              {skip.isPending ? 'Omitiendo…' : 'Omitir'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <p className="sr-only" role="status">
        {notice}
      </p>
      <ConfirmOccurrenceDialog
        occurrence={confirming}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        onDone={(m) => {
          setConfirming(null);
          setNotice(m);
        }}
      />
    </Block>
  );
}
