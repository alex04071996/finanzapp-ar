import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CreditAdjustmentReason } from '@finanzapp/contracts';
import { cn } from 'cn';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormActions, FormError, MoneyField, SelectField, TextField } from '@/features/movements/forms/fields';
import { useSaveMovement } from '@/features/movements/forms/useSaveMovement';
import { EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { creditApi } from '@/lib/api/endpoints';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { creditAdjustmentsQuery } from '@/lib/queries';
import { ADJUSTMENT_REASON_LABELS, reconcilePreview } from './logic';
import { labelOf } from '@/lib/labels';

const REASON_OPTIONS = (Object.keys(ADJUSTMENT_REASON_LABELS) as CreditAdjustmentReason[]).map((value) => ({
  value,
  label: ADJUSTMENT_REASON_LABELS[value],
}));
const NOTE_MAX = 150;

// "Conciliar con el banco" (Fase 3c-4): el usuario captura el saldo actual que
// marca su banco; la diferencia contra la deuda de la app (anterior + actual,
// sin cuotas futuras) se registra como un ajuste auditable e inmutable.
export function ReconcileDialog({
  open,
  onOpenChange,
  card,
  debt,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  card: { id: string; name: string };
  debt: { anterior: string; actual: string; total: string };
  onDone?: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Conciliar {card.name} con el banco</DialogTitle>
          <DialogDescription>
            Escribe el saldo actual que marca tu banco. La diferencia se registra como un ajuste; no se modifica ninguna compra.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ReconcileForm
            card={card}
            debt={debt}
            onCancel={() => onOpenChange(false)}
            onDone={(m) => {
              onOpenChange(false);
              onDone?.(m);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReconcileForm({
  card,
  debt,
  onCancel,
  onDone,
}: {
  card: { id: string };
  debt: { anterior: string; actual: string; total: string };
  onCancel: () => void;
  onDone: (m: string) => void;
}) {
  const fmt = useFormatters();
  const [bank, setBank] = useState('');
  const [reason, setReason] = useState<CreditAdjustmentReason | ''>('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ bank?: string; reason?: string }>({});
  const appDebt = Number(debt.total);
  const preview = reconcilePreview(bank, appDebt, Number(debt.anterior));
  const save = useSaveMovement(
    (body: Parameters<typeof creditApi.reconcile>[1]) => creditApi.reconcile(card.id, body),
    'Ajuste con el banco registrado',
    onDone,
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      bank: preview.state === 'invalid' ? preview.error : preview.state === 'equal' ? 'Coincide con la deuda de la app: no hay nada que ajustar' : undefined,
      reason: reason ? undefined : 'Elige el motivo de la diferencia',
    };
    setErrors(next);
    if (next.bank || next.reason || preview.state === 'invalid' || preview.state === 'equal') return;
    save.save({
      bank_balance: Number(bank.trim().replace(/,(?=\d{3}(\D|$))/g, '')),
      reason: reason as CreditAdjustmentReason,
      note: note.trim() || undefined,
      expected_app_balance: appDebt,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <dl className="grid gap-1.5 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Deuda del ciclo anterior</dt>
          <dd className="num">{fmt.money(debt.anterior)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Deuda del ciclo actual</dt>
          <dd className="num">{fmt.money(debt.actual)}</dd>
        </div>
        <div className="flex justify-between gap-3 border-t border-border pt-1.5 font-medium">
          <dt>Deuda según la app</dt>
          <dd className="num">{fmt.money(debt.total)}</dd>
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">Sin cuotas futuras de compras a meses (como tu saldo actual en el banco).</p>
      </dl>

      <MoneyField label="Saldo actual en tu banco" value={bank} onChange={setBank} error={errors.bank} autoFocus />

      <div role="status" aria-live="polite" className={cn('rounded-lg px-4 py-3 text-sm', preview.state === 'charge' || preview.state === 'credit' ? 'border border-border bg-card' : 'sr-only')}>
        {preview.state === 'charge' && (
          <>
            Diferencia: <span className="num font-semibold">{fmt.signedMoney(preview.diff)}</span> → se registrará un <strong>cargo</strong> de{' '}
            <span className="num">{fmt.money(preview.amount)}</span> en el ciclo actual.
          </>
        )}
        {preview.state === 'credit' && (
          <>
            Diferencia: <span className="num font-semibold">{fmt.signedMoney(preview.diff)}</span> → se registrará un <strong>abono</strong> de{' '}
            <span className="num">{fmt.money(preview.amount)}</span>:{' '}
            {preview.toPrevious > 0 && (
              <>
                <span className="num">{fmt.money(preview.toPrevious)}</span> a la deuda del ciclo anterior
                {preview.toCurrent > 0 ? ' y ' : '.'}
              </>
            )}
            {preview.toCurrent > 0 && (
              <>
                <span className="num">{fmt.money(preview.toCurrent)}</span> al ciclo actual.
              </>
            )}
          </>
        )}
        {preview.state === 'equal' && 'Coincide con la deuda de la app.'}
      </div>
      {preview.state === 'equal' && <p className="text-sm text-muted-foreground">Coincide con tu banco: no hay nada que ajustar.</p>}

      <SelectField
        label="Motivo"
        value={reason}
        onChange={(v) => setReason(v as CreditAdjustmentReason)}
        options={REASON_OPTIONS}
        placeholder="Elige"
        error={errors.reason}
      />
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={NOTE_MAX} placeholder="Ej. intereses del estado de noviembre" />
      <p className="text-[0.8125rem] text-muted-foreground">Los ajustes no se editan ni se borran; si te equivocas, concilia otra vez.</p>
      <FormError message={save.serverError} />
      <FormActions busy={save.busy} submitLabel="Registrar ajuste" onCancel={onCancel} />
    </form>
  );
}

// Historial de ajustes con el banco de una tarjeta.
export function AdjustmentsList({ cardId }: { cardId: string }) {
  const fmt = useFormatters();
  const q = useQuery(creditAdjustmentsQuery(cardId));
  if (q.isPending) return <LoadingRows rows={2} label="Cargando ajustes" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) return <EmptyState>Aún no has conciliado esta tarjeta con tu banco.</EmptyState>;
  return (
    <ul className="divide-y divide-border">
      {q.data.map((a) => (
        <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <div className="min-w-0">
            <p className="font-medium">
              {a.kind === 'charge' ? 'Cargo' : 'Abono'} · {labelOf(ADJUSTMENT_REASON_LABELS, a.reason, 'Otro')}
            </p>
            <p className="text-[0.8125rem] text-muted-foreground">
              <span className="num">{dmy(a.adjustment_date)}</span> · Banco <span className="num">{fmt.money(a.bank_balance)}</span> vs app{' '}
              <span className="num">{fmt.money(a.app_balance)}</span>
              {a.note && <> · {a.note}</>}
            </p>
          </div>
          <span className={cn('num font-semibold', a.kind === 'credit' && 'text-positive')}>
            {a.kind === 'charge' ? fmt.signedMoney(-Number(a.amount)) : fmt.signedMoney(a.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}
