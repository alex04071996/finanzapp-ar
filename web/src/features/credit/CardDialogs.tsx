import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { afterOperation } from '@/lib/queries';
import { FormActions, FormError, SelectField, TextField } from '@/features/movements/forms/fields';
import { useSaveMovement } from '@/features/movements/forms/useSaveMovement';
import { CARD_NAME_MAX, validateCard, type CardField, type CardFormState } from './logic';

const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `Día ${i + 1}` }));

export interface CardBasics {
  id: string;
  name: string;
  cut_off_day: number;
  payment_due_day: number;
  reminder_days_before: number;
}

// Crear o editar una tarjeta (mismos campos que el móvil; validaciones de CreateCardDto).
export function CardFormDialog({
  open,
  onOpenChange,
  card,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  card?: CardBasics;
  onSaved?: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{card ? 'Editar tarjeta' : 'Nueva tarjeta'}</DialogTitle>
          <DialogDescription>
            {card ? 'Los cambios de días aplican a los próximos ciclos.' : 'Solo nombre y fechas: la app no guarda datos del banco.'}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <CardForm
            card={card}
            onCancel={() => onOpenChange(false)}
            onDone={(msg) => {
              onOpenChange(false);
              onSaved?.(msg);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CardForm({ card, onCancel, onDone }: { card?: CardBasics; onCancel: () => void; onDone: (m: string) => void }) {
  const [s, setS] = useState<CardFormState>({
    name: card?.name ?? '',
    cut_off_day: card ? String(card.cut_off_day) : '',
    payment_due_day: card ? String(card.payment_due_day) : '',
    reminder_days_before: (card?.reminder_days_before as 1 | 2 | 3) ?? 2,
  });
  const [errors, setErrors] = useState<Partial<Record<CardField, string>>>({});
  const set = (k: 'name' | 'cut_off_day' | 'payment_due_day') => (v: string) => setS((p) => ({ ...p, [k]: v }));
  const save = useSaveMovement(
    (body: Parameters<typeof creditApi.createCard>[0]) => (card ? creditApi.updateCard(card.id, body) : creditApi.createCard(body)),
    card ? 'Tarjeta actualizada' : 'Tarjeta creada',
    onDone,
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateCard(s);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) save.save(r.value);
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <TextField label="Nombre" value={s.name} onChange={set('name')} error={errors.name} maxLength={CARD_NAME_MAX} placeholder="Ej. Tarjeta Azul" />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Día de corte" value={s.cut_off_day} onChange={set('cut_off_day')} options={DAY_OPTIONS} placeholder="Elige" error={errors.cut_off_day} />
        <SelectField label="Día límite de pago" value={s.payment_due_day} onChange={set('payment_due_day')} options={DAY_OPTIONS} placeholder="Elige" error={errors.payment_due_day} />
      </div>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Recordatorio de pago</legend>
        <div className="flex gap-2">
          {([1, 2, 3] as const).map((d) => (
            <label
              key={d}
              className={cn(
                'inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-lg border text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                s.reminder_days_before === d ? 'border-transparent bg-primary text-primary-foreground' : 'border-control hover:bg-muted',
              )}
            >
              <input
                type="radio"
                name="reminder"
                className="sr-only"
                checked={s.reminder_days_before === d}
                onChange={() => setS((p) => ({ ...p, reminder_days_before: d }))}
              />
              {d} {d === 1 ? 'día antes' : 'días antes'}
            </label>
          ))}
        </div>
      </fieldset>
      <FormError message={save.serverError} />
      <FormActions busy={save.busy} submitLabel={card ? 'Guardar cambios' : 'Crear tarjeta'} onCancel={onCancel} />
    </form>
  );
}

// Archivar (DELETE): misma validación que el servidor (sin deuda); confirmación.
export function ArchiveCardDialog({
  card,
  canArchive,
  open,
  onOpenChange,
  onDone,
}: {
  card: { id: string; name: string };
  canArchive: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone?: (message: string) => void;
}) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => creditApi.archiveCard(card.id),
    onSuccess: async () => {
      await afterOperation(qc);
      onOpenChange(false);
      onDone?.(`${card.name} archivada`);
    },
  });
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!m.isPending) onOpenChange(o);
        if (!o && !m.isPending) m.reset();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Archivar {card.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {canArchive
              ? 'Deja de aparecer en listas, alertas y resúmenes. Su historial (ciclos, compras, pagos y cashback) se conserva y puedes restaurarla cuando quieras.'
              : 'No se puede archivar mientras tenga deuda pendiente (ciclo anterior o actual). Liquida la deuda y vuelve a intentarlo.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {m.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(m.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{canArchive ? 'Cancelar' : 'Entendido'}</AlertDialogCancel>
          {canArchive && (
            <Button
              variant="destructive"
              aria-disabled={m.isPending || undefined}
              onClick={() => {
                if (!m.isPending) m.mutate();
              }}
            >
              {m.isPending ? 'Archivando…' : 'Archivar'}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Restaurar una tarjeta archivada.
export function useUnarchiveCard(onDone?: (message: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: { id: string; name: string }) => creditApi.unarchiveCard(c.id).then(() => c),
    onSuccess: async (c) => {
      await afterOperation(qc);
      onDone?.(`${c.name} restaurada`);
    },
  });
}
