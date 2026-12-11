import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoanDetail, PrepaymentMode } from '@finanzapp/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { loansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { DateField, FormActions, FormError, MoneyField, TextField } from '@/features/movements/forms/fields';
import { clean, MONEY, PREPAYMENT_LABELS } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — abono extra a capital (con vista previa: dry_run), conciliación
// con el estado de cuenta y edición del nombre/nota de un préstamo.
// ─────────────────────────────────────────────────────────────────────────

function useLoanOp<T>(fn: (v: T) => Promise<unknown>, onDone: (m: string) => void, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await afterOperation(qc);
      onDone(message);
    },
  });
}

/** Valor que se asienta tras `ms` sin cambios (vistas previas al escribir). */
export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ── Abono a capital ──
export function PrepaymentDialog({ loan, onOpenChange, onSaved }: { loan: LoanDetail | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={loan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Abono a capital: {loan?.lender}</DialogTitle>
          <DialogDescription>Sale de {loan?.account.name ?? 'la cuenta'} y no cuenta como gasto. Los pagos ya hechos no cambian.</DialogDescription>
        </DialogHeader>
        {loan && <PrepaymentForm loan={loan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function PrepaymentForm({ loan, onCancel, onDone }: { loan: LoanDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<PrepaymentMode>('reduce_term');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const v = Number(clean(amount));
  const amountOk = MONEY.test(clean(amount)) && v > 0 && v <= Number(loan.outstanding);
  const body = useDebounced(amountOk && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? { amount: v, date, mode } : null);
  const preview = useQuery({
    queryKey: ['loans', loan.id, 'prepay-preview', body],
    queryFn: (ctx) => loansApi.prepayPreview(loan.id, body!, { background: true, signal: ctx.signal }),
    enabled: body !== null,
    placeholderData: (prev) => prev,
    retry: false,
  });
  const save = useLoanOp((b: { amount: number; date: string; mode: PrepaymentMode }) => loansApi.prepay(loan.id, b), onDone, `Abono registrado: ${loan.lender}`);

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!MONEY.test(clean(amount)) || v <= 0) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    else if (v > Number(loan.outstanding)) errs.amount = `Hasta el saldo pendiente (${fmt.money(loan.outstanding)})`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({ amount: v, date, mode });
  }

  const rows = preview.data?.schedule ?? [];
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField value={amount} onChange={setAmount} error={errors.amount} autoFocus hint={`Saldo pendiente: ${fmt.money(loan.outstanding)}`} />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <Segmented<PrepaymentMode>
        legend="¿Qué quieres reducir?"
        name="prepay-mode"
        value={mode}
        onChange={setMode}
        options={(Object.keys(PREPAYMENT_LABELS) as PrepaymentMode[]).map((m) => ({ value: m, label: PREPAYMENT_LABELS[m] }))}
      />
      <section aria-label="Resultado del abono" aria-live="polite" className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
        {!body ? (
          <p className="text-muted-foreground">Escribe el monto para ver cómo queda tu tabla.</p>
        ) : preview.isError ? (
          <p className="text-destructive">{errorMessage(preview.error)}</p>
        ) : !preview.data ? (
          <p className="text-muted-foreground">Calculando…</p>
        ) : rows.length === 0 ? (
          <p>Con este abono liquidas el préstamo.</p>
        ) : (
          <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1">
            <dt />
            <dd className="text-right text-[0.8125rem] text-muted-foreground">Hoy</dd>
            <dd className="text-right text-[0.8125rem] text-muted-foreground">Con el abono</dd>
            <dt className="text-muted-foreground">Cuota</dt>
            <dd className="num text-right">{loan.current_payment ? fmt.money(loan.current_payment) : '—'}</dd>
            <dd className="num text-right font-semibold">{fmt.money(rows[0]!.payment)}</dd>
            <dt className="text-muted-foreground">Pagos restantes</dt>
            <dd className="num text-right">{loan.payments_left}</dd>
            <dd className="num text-right font-semibold">{rows.length}</dd>
            <dt className="text-muted-foreground">Último pago</dt>
            <dd className="num text-right">{loan.last_due ? dmy(loan.last_due) : '—'}</dd>
            <dd className="num text-right font-semibold">{dmy(rows.at(-1)!.due_date)}</dd>
            <dt className="text-muted-foreground">Saldo</dt>
            <dd className="num text-right">{fmt.money(loan.outstanding)}</dd>
            <dd className="num text-right font-semibold">{fmt.money(preview.data.outstanding)}</dd>
          </dl>
        )}
      </section>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar abono" onCancel={onCancel} />
    </form>
  );
}

// ── Conciliación ──
export function ReconcileDialog({ loan, onOpenChange, onSaved }: { loan: LoanDetail | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={loan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Conciliar con el banco: {loan?.lender}</DialogTitle>
          <DialogDescription>Escribe el saldo que dice tu estado de cuenta. Se registra la diferencia; puedes adoptar el saldo del banco.</DialogDescription>
        </DialogHeader>
        {loan && <ReconcileForm loan={loan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function ReconcileForm({ loan, onCancel, onDone }: { loan: LoanDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const [bank, setBank] = useState('');
  const [date, setDate] = useState(today);
  const [adopt, setAdopt] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useLoanOp(
    (b: { bank_balance: number; date: string; adopt: boolean }) => loansApi.reconcile(loan.id, b),
    onDone,
    adopt ? 'Saldo del banco adoptado: la tabla pendiente se regeneró' : 'Conciliación registrada',
  );
  const valid = MONEY.test(clean(bank));
  const diff = valid ? Number(clean(bank)) - Number(loan.outstanding) : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!valid) errs.bank = 'Monto de 0 o más con máximo 2 decimales';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({ bank_balance: Number(clean(bank)), date, adopt });
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Saldo según el banco" value={bank} onChange={setBank} error={errors.bank} autoFocus hint={`En la app: ${fmt.money(loan.outstanding)}`} />
        <DateField label="Fecha del estado de cuenta" value={date} onChange={setDate} error={errors.date} />
      </div>
      {diff !== null && (
        <p aria-live="polite" className="num text-sm">
          Diferencia (banco − app): <span className="font-semibold">{fmt.signedMoney(diff.toFixed(2))}</span>
          {diff === 0 && ' · cuadra'}
        </p>
      )}
      <div className="flex items-start gap-2">
        <Checkbox id="loan-adopt" checked={adopt} onCheckedChange={(c) => setAdopt(c === true)} />
        <Label htmlFor="loan-adopt" className="grid gap-1 leading-snug font-normal">
          <span className="font-medium">Adoptar el saldo del banco</span>
          <span className="text-[0.8125rem] text-muted-foreground">Regenera los pagos pendientes con la misma cuota (cambia el número de pagos). Los pagos hechos no cambian.</span>
        </Label>
      </div>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar conciliación" onCancel={onCancel} />
    </form>
  );
}

// ── Editar nombre / nota ──
export function EditLoanDialog({ loan, onOpenChange, onSaved }: { loan: LoanDetail | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={loan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar préstamo</DialogTitle>
          <DialogDescription>El monto, la tasa y el plazo no se editan: usa un abono o la conciliación.</DialogDescription>
        </DialogHeader>
        {loan && <EditForm loan={loan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({ loan, onCancel, onDone }: { loan: LoanDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const [lender, setLender] = useState(loan.lender);
  const [note, setNote] = useState(loan.note ?? '');
  const [error, setError] = useState('');
  const save = useLoanOp((b: { lender: string; note: string | null }) => loansApi.update(loan.id, b), onDone, 'Préstamo actualizado');
  function submit(e: FormEvent) {
    e.preventDefault();
    setError(lender.trim() ? '' : 'Indica quién te prestó');
    if (!lender.trim() || save.isPending) return;
    save.mutate({ lender: lender.trim(), note: note.trim() || null });
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <TextField label="¿Quién te prestó?" value={lender} onChange={setLender} error={error || undefined} maxLength={120} />
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Guardar cambios" onCancel={onCancel} />
    </form>
  );
}
