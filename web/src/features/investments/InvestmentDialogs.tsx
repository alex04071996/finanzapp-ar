import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CircleAlert } from 'lucide-react';
import type { TermEstimate, TermInvestment, TermInvestmentType, TermReinvestMode, TermSettleKind } from '@finanzapp/contracts';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { investmentsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { useDebounced } from '@/features/loans/LoanDialogs';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import {
  clean,
  DEFAULT_BASIS,
  daysBetween,
  emptyTermForm,
  fieldsBody,
  formFromInvestment,
  MONEY,
  quoteBody,
  splitReceived,
  termTypeLabel,
  validateTermForm,
  validateTerms,
  type TermFormState,
} from './logic';
import { valuesOf } from '@/lib/values';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — diálogos de inversiones a plazo. Todo cálculo (interés, ISR,
// precio del CETES) viene del servidor (POST /investments/quote) y se muestra
// como ESTIMADO. Registrar el cierre pide el monto REAL y se confirma antes.
// ─────────────────────────────────────────────────────────────────────────

const TYPES = valuesOf<TermInvestmentType>({ AL_VENCIMIENTO: true, DESCUENTO: true });

function useInvestmentOp<T, R>(fn: (v: T) => Promise<R>, onDone: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      await afterOperation(qc);
      onDone(r);
    },
  });
}

function RateField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <Field label="Tasa anual" error={error}>
      {(a) => (
        <div className="relative">
          <Input {...a} className="h-11 pr-8 md:h-10 num" inputMode="decimal" autoComplete="off" placeholder="0.00" value={value} onChange={(e) => onChange(e.target.value)} />
          <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
            %
          </span>
        </div>
      )}
    </Field>
  );
}

function PlainNumberField({ label, value, onChange, error, hint }: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string }) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(a) => <Input {...a} className="h-11 md:h-10 num" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

/** Estimado del servidor (bruto, ISR por ejercicio, neto). */
export function EstimateTable({ e, fmt, caption }: { e: TermEstimate; fmt: Formatters; caption: string }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-1 text-left text-[0.8125rem] text-muted-foreground">{caption}</caption>
      <tbody className="num">
        <tr>
          <th scope="row" className="py-0.5 text-left font-normal text-muted-foreground">
            Interés bruto ({e.days_total} días)
          </th>
          <td className="text-right">{fmt.money(e.gross_interest)}</td>
        </tr>
        {e.isr_segments.map((s) => (
          <tr key={s.year}>
            <th scope="row" className="py-0.5 text-left font-normal text-muted-foreground">
              ISR {s.year}: {s.days} días al {Number(s.rate).toFixed(2)} %{s.assumed ? ' (tasa supuesta)' : ''}
            </th>
            <td className="text-right">−{fmt.money(s.amount)}</td>
          </tr>
        ))}
        <tr className="border-t border-border">
          <th scope="row" className="pt-1 text-left font-semibold">
            Neto esperado
          </th>
          <td className="pt-1 text-right font-semibold">{fmt.money(e.net_interest)}</td>
        </tr>
      </tbody>
    </table>
  );
}

// ── Alta / edición ──────────────────────────────────────────────────────
export function InvestmentFormDialog({
  open,
  onOpenChange,
  investment,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  investment?: TermInvestment;
  onSaved: (m: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{investment ? `Editar: ${investment.institution}` : 'Nueva inversión a plazo'}</DialogTitle>
          <DialogDescription>
            {investment
              ? 'Cambiar el monto, la cuenta o el inicio vuelve a registrar la salida de la cuenta.'
              : 'El dinero sale de la cuenta que elijas. No es gasto ni cambia tu posición neta: pasa de disponible a invertido a plazo.'}
          </DialogDescription>
        </DialogHeader>
        {open && <InvestmentForm investment={investment} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function InvestmentForm({ investment, onCancel, onDone }: { investment?: TermInvestment; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const navigate = useNavigate();
  const accounts = useAccountOptions();
  const [s, setS] = useState<TermFormState>(() => (investment ? formFromInvestment(investment) : emptyTermForm(today)));
  const [errors, setErrors] = useState<ReturnType<typeof validateTermForm>>({});
  const set = <K extends keyof TermFormState>(k: K) => (v: TermFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  const setType = (t: TermInvestmentType) => setS((p) => ({ ...p, type: t, day_basis: DEFAULT_BASIS[t] }));
  const isCetes = s.type === 'DESCUENTO';

  // Vista previa (estimado del servidor) cuando los términos son válidos; en CETES sin precio → precio sugerido.
  const previewOk = Object.keys(validateTerms(s, today, { amountOptional: isCetes })).length === 0;
  const body = useDebounced(previewOk ? quoteBody(s) : null);
  const quote = useQuery({
    queryKey: ['investments', 'quote', body],
    queryFn: (ctx) => investmentsApi.quote(body!, { background: true, signal: ctx.signal }),
    enabled: body !== null,
    placeholderData: (prev) => prev,
    retry: false,
  });

  const save = useInvestmentOp(
    () =>
      investment
        ? investmentsApi.update(investment.id, { ...fieldsBody(s), ...(s.source_account_id ? { source_account_id: s.source_account_id } : {}) })
        : investmentsApi.create({ ...fieldsBody(s), source_account_id: s.source_account_id, record_outflow: s.record_outflow }),
    (r) => {
      onDone(investment ? 'Inversión actualizada' : `Inversión registrada: ${r.institution}`);
      if (!investment) void navigate({ to: '/investments/$investmentId', params: { investmentId: r.id } });
    },
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateTermForm(s, today, Boolean(investment));
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }

  const days = /^\d{4}-\d{2}-\d{2}$/.test(s.start_date) && /^\d{4}-\d{2}-\d{2}$/.test(s.maturity_date) ? daysBetween(s.start_date, s.maturity_date) : null;
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField label="Institución" value={s.institution} onChange={set('institution')} error={errors.institution} maxLength={120} placeholder="Ej. Cetesdirecto" />
        <TextField label="Nombre (opcional)" value={s.name} onChange={set('name')} maxLength={120} placeholder="Ej. Pagaré 28 días" />
      </div>
      {!investment && (
        <Segmented<TermInvestmentType> legend="Tipo de rendimiento" name="term-type" value={s.type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: termTypeLabel(t) }))} />
      )}
      {isCetes && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <PlainNumberField label="Títulos" value={s.titles} onChange={set('titles')} error={errors.titles} />
          <PlainNumberField label="Valor nominal por título" value={s.face_value} onChange={set('face_value')} error={errors.face_value} hint="En CETES es de $10." />
        </div>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <RateField value={s.annual_rate} onChange={set('annual_rate')} error={errors.annual_rate} />
        <Segmented<'360' | '365'>
          legend="Base de días"
          name="term-basis"
          value={String(s.day_basis) as '360' | '365'}
          onChange={(v) => set('day_basis')(v === '360' ? 360 : 365)}
          options={[
            { value: '360', label: '360' },
            { value: '365', label: '365' },
          ]}
        />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <DateField label="Fecha de inicio" value={s.start_date} onChange={set('start_date')} error={errors.start_date} />
        <Field label="Vencimiento" error={errors.maturity_date} hint={days !== null && days > 0 ? `Plazo: ${days} días` : undefined}>
          {(a) => <Input {...a} type="date" className="h-11 md:h-10" value={s.maturity_date} onChange={(e) => set('maturity_date')(e.target.value)} />}
        </Field>
      </div>
      <MoneyField
        label={isCetes ? 'Precio pagado (total)' : 'Monto invertido'}
        value={s.amount}
        onChange={set('amount')}
        error={errors.amount}
        hint={
          isCetes && quote.data?.suggested_price ? (
            <span className="flex flex-wrap items-center gap-2">
              Precio sugerido: <span className="num">{fmt.money(quote.data.suggested_price)}</span>
              <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => set('amount')(quote.data!.suggested_price!)}>
                Usar
              </Button>
            </span>
          ) : undefined
        }
      />
      <SelectField
        label="Cuenta de origen"
        value={s.source_account_id}
        onChange={set('source_account_id')}
        options={accounts.options}
        loading={accounts.loading}
        placeholder={investment ? `${investment.source_account.name}${investment.source_account.archived ? ' (archivada)' : ''}` : 'Elige la cuenta'}
        error={errors.source_account_id}
      />
      {!investment && (
        <div className="flex items-start gap-2">
          <Checkbox id="term-outflow" checked={!s.record_outflow} onCheckedChange={(c) => set('record_outflow')(c !== true)} />
          <Label htmlFor="term-outflow" className="grid gap-1 leading-snug font-normal">
            <span className="font-medium">Ya la tenía: registrar sin salida de la cuenta</span>
            <span className="text-[0.8125rem] text-muted-foreground">Márcalo si el dinero ya no está en tu saldo (la abriste antes de usar la app).</span>
          </Label>
        </div>
      )}
      <TextField label="Nota (opcional)" value={s.note} onChange={set('note')} maxLength={500} />

      <section aria-label="Estimado" aria-live="polite" className="grid gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3">
        {!previewOk ? (
          <p className="text-sm text-muted-foreground">Completa tasa, fechas y monto para ver el estimado.</p>
        ) : quote.isError ? (
          <p className="text-sm text-destructive">{errorMessage(quote.error)}</p>
        ) : !quote.data ? (
          <p className="text-sm text-muted-foreground">Calculando…</p>
        ) : (
          <EstimateTable e={quote.data.estimate} fmt={fmt} caption="Estimado al vencimiento (el ISR es una estimación sobre el capital)" />
        )}
      </section>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={investment ? 'Guardar cambios' : 'Registrar inversión'} onCancel={onCancel} />
    </form>
  );
}

// ── Vencimiento, retiro anticipado o reinversión (con confirmación) ──────
export type CloseMode = { kind: TermSettleKind; reinvest: boolean };

export function CloseInvestmentDialog({
  investment,
  mode,
  onOpenChange,
  onSaved,
}: {
  investment: TermInvestment | null;
  mode: CloseMode;
  onOpenChange: (o: boolean) => void;
  onSaved: (m: string) => void;
}) {
  const title = mode.reinvest ? 'Reinvertir' : mode.kind === 'maturity' ? 'Registrar vencimiento' : 'Retiro anticipado';
  return (
    <Dialog open={investment !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {title}: {investment?.institution}
          </DialogTitle>
          <DialogDescription>
            {mode.reinvest
              ? 'Se registra lo que llegó y, en la misma operación, se abre la siguiente inversión.'
              : 'Captura el monto REAL que llegó a tu cuenta: ese manda sobre el estimado.'}
          </DialogDescription>
        </DialogHeader>
        {investment && <CloseForm key={`${investment.id}-${mode.kind}-${mode.reinvest}`} inv={investment} mode={mode} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function CloseForm({ inv, mode, onCancel, onDone }: { inv: TermInvestment; mode: CloseMode; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const navigate = useNavigate();
  const accounts = useAccountOptions();
  const matured = inv.maturity_date <= today;
  const [kind, setKind] = useState<TermSettleKind>(mode.reinvest ? (matured ? 'maturity' : 'withdrawal') : mode.kind);
  const [date, setDate] = useState(kind === 'maturity' && matured ? inv.maturity_date : today);
  const [received, setReceived] = useState(kind === 'maturity' ? inv.estimate.expected_total : '');
  const [accountId, setAccountId] = useState(inv.source_account.archived ? '' : inv.source_account.id);
  const [reMode, setReMode] = useState<TermReinvestMode>('capital_interest');
  const [next, setNext] = useState<TermFormState>(() => ({ ...formFromInvestment(inv), amount: '', name: inv.name ?? '', note: '', maturity_date: '' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const setN = <K extends keyof TermFormState>(k: K) => (v: TermFormState[K]) => setNext((p) => ({ ...p, [k]: v }));

  const save = useInvestmentOp(
    () => {
      const base = { kind, date, received_amount: Number(clean(received)), payout_account_id: accountId };
      if (!mode.reinvest) return investmentsApi.settle(inv.id, base);
      const f = fieldsBody({ ...next, start_date: date });
      return investmentsApi.reinvest(inv.id, {
        ...base,
        mode: reMode,
        next: { institution: f.institution, name: f.name, type: f.type, titles: f.titles, face_value: f.face_value, annual_rate: f.annual_rate, day_basis: f.day_basis, maturity_date: f.maturity_date, note: f.note },
      });
    },
    (r) => {
      onDone(mode.reinvest ? `Reinvertida: ${r.institution}` : kind === 'maturity' ? `Vencimiento registrado: ${inv.institution}` : `Retiro registrado: ${inv.institution}`);
      if (mode.reinvest) void navigate({ to: '/investments/$investmentId', params: { investmentId: r.id } });
    },
  );

  function review(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!MONEY.test(clean(received))) errs.received = 'Monto de 0 o más con máximo 2 decimales';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    else if (date < inv.start_date) errs.date = `No antes del inicio (${dmy(inv.start_date)})`;
    else if (kind === 'maturity' && date < inv.maturity_date) errs.date = `El vencimiento es el ${dmy(inv.maturity_date)}; antes, es retiro anticipado`;
    else if (kind === 'withdrawal' && date >= inv.maturity_date) errs.date = `En o después del vencimiento (${dmy(inv.maturity_date)}) regístrala como vencida`;
    if (!accountId) errs.account = 'Elige la cuenta';
    if (mode.reinvest) {
      const nErr = validateTerms({ ...next, amount: '1', start_date: date }, today, { skipStart: true });
      if (nErr.annual_rate) errs.rate = nErr.annual_rate;
      if (nErr.titles) errs.titles = nErr.titles;
      if (nErr.face_value) errs.face = nErr.face_value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(next.maturity_date) || next.maturity_date <= date) errs.next_maturity = 'Posterior a la fecha de reinversión';
      if (!next.institution.trim()) errs.institution = 'Indica la institución';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setConfirming(true);
  }

  const split = splitReceived(inv.amount, clean(received) || '0');
  const account = accounts.options.find((o) => o.value === accountId)?.label ?? inv.source_account.name;
  const reAmount = reMode === 'capital' ? Number(inv.amount) : Number(clean(received) || '0');

  if (confirming) {
    return (
      <div className="grid gap-4">
        <ul className="num grid gap-1.5 text-sm" aria-label="Lo que se registrará">
          <li>
            Regresa a <strong>{account}</strong>: {fmt.money(split.capital)} de capital
          </li>
          {split.result > 0 && <li>Rendimiento: {fmt.money(split.interest)} (cuenta como «Rendimientos»)</li>}
          {split.result < 0 && (
            <li className="flex items-center gap-1.5 text-negative">
              <CircleAlert className="size-4" aria-hidden="true" />
              Pérdida: {fmt.signedMoney(split.result)} (no cuenta como gasto; baja tu posición neta)
            </li>
          )}
          {split.result === 0 && <li>Sin rendimiento.</li>}
          {mode.reinvest && (
            <li>
              Se reinvierten {fmt.money(reAmount)} hasta el {dmy(next.maturity_date)}
              {reMode === 'capital' && split.interest > 0 ? `; el rendimiento queda en ${account}` : ''}
            </li>
          )}
        </ul>
        <p className="text-[0.8125rem] text-muted-foreground">Una vez registrada, la inversión no se puede reabrir.</p>
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="lg" className="h-11 md:h-10" onClick={() => setConfirming(false)} disabled={save.isPending}>
            Corregir
          </Button>
          <Button
            type="button"
            size="lg"
            className="h-11 min-w-32 md:h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={save.isPending || undefined}
            onClick={() => !save.isPending && save.mutate(undefined)}
          >
            {save.isPending ? 'Registrando…' : 'Confirmar'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={review} className="grid gap-4" noValidate>
      <p className="num text-sm text-muted-foreground">
        Capital {fmt.money(inv.amount)} · vence {dmy(inv.maturity_date)} · neto estimado {fmt.money(inv.estimate.net_interest)} (total {fmt.money(inv.estimate.expected_total)})
      </p>
      {mode.reinvest && (
        <Segmented<TermSettleKind>
          legend="¿Cómo terminó?"
          name="term-kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'maturity', label: 'Venció' },
            { value: 'withdrawal', label: 'Retiro anticipado' },
          ]}
        />
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Monto recibido" value={received} onChange={setReceived} error={errors.received} autoFocus hint="Capital + rendimiento neto que llegó." />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <SelectField label="Cuenta destino" value={accountId} onChange={setAccountId} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      {mode.reinvest && (
        <fieldset className="grid gap-4 rounded-lg border border-border px-4 py-3">
          <legend className="px-1 text-sm font-semibold">Nueva inversión</legend>
          <Segmented<TermReinvestMode>
            legend="¿Cuánto reinviertes?"
            name="term-remode"
            value={reMode}
            onChange={setReMode}
            options={[
              { value: 'capital_interest', label: 'Capital + interés' },
              { value: 'capital', label: 'Solo el capital' },
            ]}
          />
          <TextField label="Institución" value={next.institution} onChange={setN('institution')} error={errors.institution} maxLength={120} />
          {next.type === 'DESCUENTO' && (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <PlainNumberField label="Títulos" value={next.titles} onChange={setN('titles')} error={errors.titles} />
              <PlainNumberField label="Valor nominal por título" value={next.face_value} onChange={setN('face_value')} error={errors.face} />
            </div>
          )}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <RateField value={next.annual_rate} onChange={setN('annual_rate')} error={errors.rate} />
            <Field label="Nuevo vencimiento" error={errors.next_maturity}>
              {(a) => <Input {...a} type="date" className="h-11 md:h-10" value={next.maturity_date} onChange={(e) => setN('maturity_date')(e.target.value)} />}
            </Field>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            Mismo tipo ({termTypeLabel(next.type)}) y base de {next.day_basis} días; inicia el día de la reinversión.
          </p>
        </fieldset>
      )}
      <FormActions busy={false} submitLabel="Revisar" onCancel={onCancel} />
    </form>
  );
}

// ── Borrar (solo sin movimientos: "ya invertida" sin cerrar) ─────────────
export function DeleteInvestmentDialog({ investment, onOpenChange, onDeleted }: { investment: TermInvestment | null; onOpenChange: (o: boolean) => void; onDeleted: (m: string) => void }) {
  const del = useInvestmentOp((t: TermInvestment) => investmentsApi.remove(t.id), () => onDeleted(`Inversión borrada: ${investment?.institution ?? ''}`));
  return (
    <AlertDialog
      open={investment !== null}
      onOpenChange={(o) => {
        if (!o && !del.isPending) {
          onOpenChange(false);
          del.reset();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Borrar la inversión en {investment?.institution}?</AlertDialogTitle>
          <AlertDialogDescription>No tiene movimientos (se registró sin salida de la cuenta), así que se borra por completo.</AlertDialogDescription>
        </AlertDialogHeader>
        {del.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(del.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={del.isPending}>Volver</AlertDialogCancel>
          <Button
            variant="destructive"
            className="aria-disabled:opacity-70"
            aria-disabled={del.isPending || undefined}
            onClick={() => investment && !del.isPending && del.mutate(investment, { onSuccess: () => onOpenChange(false) })}
          >
            {del.isPending ? 'Borrando…' : 'Borrar'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
