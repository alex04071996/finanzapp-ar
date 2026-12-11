import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PendingOccurrence } from '@finanzapp/contracts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { recurringApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { afterOperation, recurringDetailQuery } from '@/lib/queries';
import { DateField, FormActions, FormError, MoneyField } from '@/features/movements/forms/fields';
import { KIND_LABELS, sourceText } from './labels';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — confirmar una ocurrencia: monto prellenado si es fijo (editable),
// obligatorio si es variable (con el último y el promedio como pista), y fecha
// editable. El servidor registra el movimiento con los servicios de siempre; una
// ocurrencia ya resuelta → 409 ALREADY_CONFIRMED (se muestra tal cual).
// ─────────────────────────────────────────────────────────────────────────

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

export function ConfirmOccurrenceDialog({
  occurrence,
  onOpenChange,
  onDone,
}: {
  occurrence: PendingOccurrence | null;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
}) {
  return (
    <Dialog open={occurrence !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {occurrence && <ConfirmForm o={occurrence} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmForm({ o, onCancel, onDone }: { o: PendingOccurrence; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const today = useToday();
  const t = o.template;
  const variable = t.amount === null;
  // Fase 9-1: el pago de un préstamo es la cuota de su tabla (el servidor separa capital, interés e IVA).
  const isLoan = t.kind === 'loan_payment';
  const [amount, setAmount] = useState(t.amount ?? '');
  const [date, setDate] = useState(o.due_date > today ? today : o.due_date);
  const [errors, setErrors] = useState<{ amount?: string; date?: string }>({});
  // Pista para las variables: último monto y promedio (del detalle de la plantilla).
  const detail = useQuery({ ...recurringDetailQuery(t.id), enabled: variable });
  const stats = detail.data?.variable_stats ?? null;

  const save = useMutation({
    mutationFn: (body: { amount?: number; date: string }) => recurringApi.confirm(t.id, o.due_date, body),
    onSuccess: async () => {
      await afterOperation(qc);
      onDone(`Registrado: ${t.description}`);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = amount.replace(/,/g, '').trim();
    const errs: typeof errors = {};
    if (!isLoan && (!MONEY.test(clean) || Number(clean) <= 0)) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.date = 'Fecha inválida';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(isLoan ? { date } : { amount: Number(clean), date });
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Confirmar: {t.description}</DialogTitle>
        <DialogDescription>
          {labelOf(KIND_LABELS, t.kind, 'Movimiento')} · {sourceText(t)} · del {dmy(o.due_date)}
          {t.category ? ` · ${categoryLabel(t.category)}` : ''}
        </DialogDescription>
      </DialogHeader>
      {o.failure && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          No se registró automáticamente: {o.failure.message}
        </p>
      )}
      {isLoan ? (
        <p className="text-sm">
          Cuota de la tabla: <span className="num font-semibold">{fmt.money(t.amount ?? '0')}</span>
          <span className="block text-[0.8125rem] text-muted-foreground">El capital no cuenta como gasto; el interés y su IVA sí.</span>
        </p>
      ) : (
      <MoneyField
        label={variable ? 'Monto (variable)' : 'Monto'}
        value={amount}
        onChange={setAmount}
        error={errors.amount}
        autoFocus
        hint={
          variable
            ? stats
              ? `Último: ${fmt.money(stats.last)} · promedio de los últimos ${Math.min(stats.count, 6)}: ${fmt.money(stats.avg_last_6)}`
              : 'Primer registro de este servicio.'
            : 'Monto fijo de la plantilla; puedes ajustarlo solo para esta vez.'
        }
      />
      )}
      <DateField label="Fecha del movimiento" value={date} onChange={setDate} error={errors.date} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Confirmar y registrar" onCancel={onCancel} />
    </form>
  );
}
