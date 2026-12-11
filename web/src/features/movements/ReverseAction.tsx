import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import type { MovementDto } from '@finanzapp/contracts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { movementsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { accountDisplay } from './display';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — anular un pago de tarjeta o un traspaso registrado por error (solo web).
// El servidor registra HOY una operación inversa ligada; la original no se borra y ambas
// quedan marcadas. Solo en el periodo abierto (el feed da el motivo si no se puede).
// ─────────────────────────────────────────────────────────────────────────

export function reversalEffect(m: MovementDto): string {
  if (m.kind === 'card_payment') {
    const card = m.paid_card?.name ?? 'la tarjeta';
    return `El dinero regresa a ${m.account.name} y la deuda de ${card} vuelve a como estaba antes del pago.`;
  }
  const other = m.counterpart?.name ?? 'la otra cuenta';
  return `El dinero vuelve a salir de ${m.flow === 'out' ? other : m.account.name} y regresa a ${m.flow === 'out' ? m.account.name : other}.`;
}

export function ReverseAction({ m, onDone }: { m: MovementDto; onDone: (message: string) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const noun = m.kind === 'card_payment' ? 'pago' : 'traspaso';

  const reverse = useMutation({
    mutationFn: () => movementsApi.reverse(m.id),
    onSuccess: async () => {
      await afterOperation(qc);
      setOpen(false);
      onDone(m.kind === 'card_payment' ? 'Pago anulado' : 'Traspaso anulado');
    },
  });

  if (m.reversal) {
    return (
      <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
        {m.reversal.role === 'reversed'
          ? `Anulado el ${dmy(m.reversal.date)} con una operación inversa. No cuenta: el ${noun} y su anulación se compensan.`
          : `Es la anulación de un ${noun} del ${dmy(m.reversal.date)}.`}
      </p>
    );
  }
  if (!m.reversible) {
    return m.reversal_block ? (
      <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">No se puede anular: {m.reversal_block}.</p>
    ) : null;
  }

  return (
    <>
      <div>
        <Button variant="outline" size="lg" className="h-10" onClick={() => setOpen(true)}>
          <Undo2 aria-hidden="true" />
          Anular {noun}
        </Button>
      </div>
      <AlertDialog
        open={open}
        onOpenChange={(o) => {
          if (!reverse.isPending) setOpen(o);
          if (!o) reverse.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Anular este {noun}?</AlertDialogTitle>
            <AlertDialogDescription>
              {accountDisplay(m)} · {fmt.money(m.amount)} · {dmy(m.date)}. Se registra hoy una operación inversa: {reversalEffect(m)} El{' '}
              {noun} no se borra; los dos quedan marcados y no se pueden volver a anular.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {reverse.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage(reverse.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel aria-disabled={reverse.isPending || undefined}>Cancelar</AlertDialogCancel>
            <Button
              aria-disabled={reverse.isPending || undefined}
              onClick={() => {
                if (!reverse.isPending) reverse.mutate();
              }}
            >
              {reverse.isPending ? 'Anulando…' : `Anular ${noun}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
