import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleSlash, MoreHorizontal } from 'lucide-react';
import type { LoanGiven, LoansGivenResponse } from '@finanzapp/contracts';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { loansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, dmyInstant, useToday } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { afterOperation, loansGivenQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { DateField, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import { clean, collectedProgress, MONEY } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — préstamos OTORGADOS (pestaña de "Préstamos"). Prestar saca el dinero
// de la cuenta y cada cobro lo devuelve, sin ser gasto ni ingreso. "Marcar cobrado"
// registra el resto como último cobro; "Cancelar" (con confirmación) deja el
// pendiente como no recuperado y conserva el registro. No se reactivan.
// ─────────────────────────────────────────────────────────────────────────

type Dialog = { type: 'edit' | 'collect' | 'collectRest' | 'cancel'; loan: LoanGiven } | null;

export function GivenLoansSection({ onNotice }: { onNotice: (m: string) => void }) {
  const fmt = useFormatters();
  const q = useQuery(loansGivenQuery());
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  if (q.isPending) {
    return (
      <Block title="Préstamos otorgados">
        <LoadingRows rows={3} label="Cargando préstamos otorgados" />
      </Block>
    );
  }
  if (q.isError) {
    return (
      <Block title="Préstamos otorgados">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Block>
    );
  }
  const active = q.data.items.filter((l) => l.status === 'active');
  const closed = q.data.items.filter((l) => l.status !== 'active');
  return (
    <>
      <GivenTotals data={q.data} fmt={fmt} />
      <Block title={`Por cobrar (${active.length})`}>
        {active.length === 0 ? (
          <EmptyState>No tienes préstamos por cobrar. Registra uno cuando le prestes dinero a alguien.</EmptyState>
        ) : (
          <ul className="divide-y divide-border" aria-label="Préstamos otorgados activos">
            {active.map((l) => (
              <GivenRow key={l.id} l={l} fmt={fmt} onAction={(type) => setDialog({ type, loan: l })} />
            ))}
          </ul>
        )}
      </Block>
      {closed.length > 0 && (
        <details className="rounded-card border border-border bg-card px-6 py-4">
          <summary className="cursor-pointer font-semibold">Cobrados y cancelados ({closed.length})</summary>
          <ul className="mt-3 divide-y divide-border text-sm" aria-label="Préstamos otorgados cerrados">
            {closed.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="font-medium text-foreground">{l.borrower}</span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  {l.status === 'collected' ? (
                    <>
                      <CircleCheck className="size-4 text-positive" aria-hidden="true" />
                      Cobrado el <span className="num">{l.collected_at ? dmyInstant(l.collected_at) : '—'}</span> · {fmt.money(l.principal)}
                    </>
                  ) : (
                    <>
                      <CircleSlash className="size-4 text-warning" aria-hidden="true" />
                      Cancelado el <span className="num">{l.cancelled_at ? dmyInstant(l.cancelled_at) : '—'}</span> · cobrado {fmt.money(l.collected)} · no
                      recuperado <span className="num">{fmt.money(l.written_off ?? '0')}</span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <GivenFormDialog open={dialog?.type === 'edit'} loan={dialog?.type === 'edit' ? dialog.loan : undefined} onOpenChange={(o) => !o && close()} onSaved={onNotice} />
      <CollectDialog loan={dialog?.type === 'collect' || dialog?.type === 'collectRest' ? dialog.loan : null} rest={dialog?.type === 'collectRest'} onOpenChange={(o) => !o && close()} onSaved={onNotice} />
      <CancelGivenDialog loan={dialog?.type === 'cancel' ? dialog.loan : null} onOpenChange={(o) => !o && close()} onSaved={onNotice} />
    </>
  );
}

function GivenTotals({ data, fmt }: { data: LoansGivenResponse; fmt: Formatters }) {
  return (
    <Block title="Resumen">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Por cobrar</dt>
          <dd className="num text-2xl font-semibold text-foreground">{fmt.money(data.totals.receivable)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[0.8125rem] text-muted-foreground">Préstamos activos</dt>
          <dd className="num text-2xl font-semibold text-foreground">{data.totals.active_count}</dd>
        </div>
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">No se suma a tu posición neta: se muestra aparte en el Resumen.</p>
    </Block>
  );
}

function GivenRow({ l, fmt, onAction }: { l: LoanGiven; fmt: Formatters; onAction: (t: 'edit' | 'collect' | 'collectRest' | 'cancel') => void }) {
  const pct = collectedProgress(l);
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-4">
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold text-foreground">{l.borrower}</span>
          <span className="num text-[0.8125rem] text-muted-foreground">
            el {dmy(l.date)} · desde {l.account.name}
            {l.account.archived ? ' (archivada)' : ''}
          </span>
        </div>
        <div role="img" aria-label={`Cobrado: ${pct} % de ${fmt.money(l.principal)}`} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="num text-sm text-foreground">
          Te deben {fmt.money(l.outstanding)} de {fmt.money(l.principal)} · cobrado {fmt.money(l.collected)}
        </p>
        {l.collections.length > 0 && (
          <p className="num text-[0.8125rem] text-muted-foreground">
            Cobros: {l.collections.map((c) => `${dmy(c.date)} ${fmt.money(c.amount)}`).join(' · ')}
          </p>
        )}
        {l.note && <p className="text-[0.8125rem] text-muted-foreground">{l.note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => onAction('collect')}>
          Registrar cobro
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAction('collectRest')}>
          Marcar cobrado
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="size-9" aria-label={`Más acciones de ${l.borrower}`}>
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onAction('edit')}>Editar nombre o nota</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('cancel')}>
              Cancelar préstamo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function useGivenOp<T>(fn: (v: T) => Promise<unknown>, onDone: (m: string) => void, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await afterOperation(qc);
      onDone(message);
    },
  });
}

// ── Alta / edición ──
export function GivenFormDialog({
  open,
  onOpenChange,
  loan,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan?: LoanGiven;
  onSaved: (m: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{loan ? `Editar: ${loan.borrower}` : 'Nuevo préstamo otorgado'}</DialogTitle>
          <DialogDescription>
            {loan ? 'El monto, la fecha y la cuenta no se editan.' : 'El dinero sale de la cuenta que elijas. No cuenta como gasto: lo que te paguen tampoco es ingreso.'}
          </DialogDescription>
        </DialogHeader>
        {open && <GivenForm loan={loan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function GivenForm({ loan, onCancel, onDone }: { loan?: LoanGiven; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const accounts = useAccountOptions();
  const [borrower, setBorrower] = useState(loan?.borrower ?? '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState(loan?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useGivenOp(
    () =>
      loan
        ? loansApi.givenUpdate(loan.id, { borrower: borrower.trim(), note: note.trim() || null })
        : loansApi.givenCreate({ borrower: borrower.trim(), amount: Number(clean(amount)), date, account_id: accountId, note: note.trim() || null }),
    onDone,
    loan ? 'Préstamo actualizado' : `Préstamo registrado: ${borrower.trim()}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!borrower.trim()) errs.borrower = 'Indica a quién le prestaste';
    if (!loan) {
      if (!MONEY.test(clean(amount)) || Number(clean(amount)) <= 0) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
      if (!accountId) errs.account = 'Elige la cuenta';
    }
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <TextField label="¿A quién le prestaste?" value={borrower} onChange={setBorrower} error={errors.borrower} maxLength={120} placeholder="Ej. Primo Luis" />
      {!loan && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <MoneyField value={amount} onChange={setAmount} error={errors.amount} />
            <DateField value={date} onChange={setDate} error={errors.date} />
          </div>
          <SelectField
            label="Cuenta de origen"
            value={accountId}
            onChange={setAccountId}
            options={accounts.options}
            loading={accounts.loading}
            placeholder="Elige la cuenta"
            error={errors.account}
          />
        </>
      )}
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={loan ? 'Guardar cambios' : 'Registrar préstamo'} onCancel={onCancel} />
    </form>
  );
}

// ── Cobro (parcial) o "Marcar cobrado" (el resto) ──
function CollectDialog({ loan, rest, onOpenChange, onSaved }: { loan: LoanGiven | null; rest: boolean; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={loan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {rest ? 'Marcar cobrado' : 'Registrar cobro'}: {loan?.borrower}
          </DialogTitle>
          <DialogDescription>
            {rest ? 'Se registra lo pendiente como último cobro y el préstamo queda cobrado.' : 'Lo que te pagaron entra a la cuenta. No cuenta como ingreso.'}
          </DialogDescription>
        </DialogHeader>
        {loan && <CollectForm loan={loan} rest={rest} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function CollectForm({ loan, rest, onCancel, onDone }: { loan: LoanGiven; rest: boolean; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const accounts = useAccountOptions();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState(loan.account.archived ? '' : loan.account.id);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useGivenOp(
    () =>
      rest
        ? loansApi.givenCollectRest(loan.id, { date, account_id: accountId })
        : loansApi.givenCollect(loan.id, { amount: Number(clean(amount)), date, account_id: accountId }),
    onDone,
    rest ? `Cobrado: ${loan.borrower}` : `Cobro registrado: ${loan.borrower}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const v = Number(clean(amount));
    if (!rest) {
      if (!MONEY.test(clean(amount)) || v <= 0) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
      else if (v > Number(loan.outstanding)) errs.amount = `Hasta lo pendiente (${fmt.money(loan.outstanding)})`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    else if (date < loan.date) errs.date = `No antes del préstamo (${dmy(loan.date)})`;
    if (!accountId) errs.account = 'Elige la cuenta';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {rest ? (
        <p className="text-sm">
          Monto del último cobro: <span className="num font-semibold">{fmt.money(loan.outstanding)}</span>
        </p>
      ) : (
        <MoneyField value={amount} onChange={setAmount} error={errors.amount} autoFocus hint={`Pendiente: ${fmt.money(loan.outstanding)}`} />
      )}
      <DateField value={date} onChange={setDate} error={errors.date} />
      <SelectField label="Cuenta destino" value={accountId} onChange={setAccountId} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={rest ? 'Marcar cobrado' : 'Registrar cobro'} onCancel={onCancel} />
    </form>
  );
}

// ── Cancelar (con confirmación; el pendiente queda como no recuperado) ──
function CancelGivenDialog({ loan, onOpenChange, onSaved }: { loan: LoanGiven | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  const fmt = useFormatters();
  const [note, setNote] = useState('');
  const cancel = useGivenOp((l: LoanGiven) => loansApi.givenCancel(l.id, { note: note.trim() || null }), onSaved, `Préstamo cancelado: ${loan?.borrower ?? ''}`);
  return (
    <AlertDialog
      open={loan !== null}
      onOpenChange={(o) => {
        if (!o && !cancel.isPending) {
          onOpenChange(false);
          cancel.reset();
          setNote('');
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Cancelar el préstamo a {loan?.borrower}?</AlertDialogTitle>
          <AlertDialogDescription>
            {loan ? `Quedarán ${fmt.money(loan.outstanding)} como no recuperado. ` : ''}No se registra ningún movimiento ni gasto, y el préstamo se conserva
            (no se puede reactivar).
          </AlertDialogDescription>
        </AlertDialogHeader>
        <TextField label="Motivo (opcional)" value={note} onChange={setNote} maxLength={200} />
        {cancel.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(cancel.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancel.isPending}>Volver</AlertDialogCancel>
          <Button
            variant="destructive"
            className="aria-disabled:opacity-70"
            aria-disabled={cancel.isPending || undefined}
            onClick={() => {
              if (loan && !cancel.isPending)
                cancel.mutate(loan, {
                  onSuccess: () => {
                    onOpenChange(false);
                    setNote('');
                  },
                });
            }}
          >
            {cancel.isPending ? 'Cancelando…' : 'Cancelar préstamo'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
