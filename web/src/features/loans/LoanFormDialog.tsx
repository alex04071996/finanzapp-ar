import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { LoanFrequency, LoanKind, LoanPreviewRequest } from '@finanzapp/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import { useDebounced } from './LoanDialogs';
import { clean, LOAN_FREQUENCY_LABELS, LOAN_KIND_LABELS, VAT_DEFAULT, validateLoan, type LoanFormState } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — alta de un préstamo recibido con VISTA PREVIA de la tabla (la
// calcula el servidor: POST /loans/preview). El IVA sobre intereses se propone
// según el tipo hasta que el usuario lo cambia.
// ─────────────────────────────────────────────────────────────────────────

export function LoanFormDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nuevo préstamo recibido</DialogTitle>
          <DialogDescription>
            Con tasa fija y cuota total fija (incluye el IVA de los intereses cuando aplica). Se crea un pago recurrente que siempre pide tu confirmación.
          </DialogDescription>
        </DialogHeader>
        {open && <LoanForm onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function LoanForm({ onCancel, onDone }: { onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const accounts = useAccountOptions();
  const [s, setS] = useState<LoanFormState>({
    kind: 'personal',
    lender: '',
    principal: '',
    annual_rate: '',
    term_payments: '',
    frequency: 'monthly',
    vat_on_interest: VAT_DEFAULT.personal,
    disbursement_date: today,
    first_payment_date: '',
    account_id: '',
    register_disbursement: true,
    note: '',
  });
  const [vatTouched, setVatTouched] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof validateLoan>>({});
  const set = <K extends keyof LoanFormState>(k: K) => (v: LoanFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  const setKind = (k: LoanKind) => setS((p) => ({ ...p, kind: k, vat_on_interest: vatTouched ? p.vat_on_interest : VAT_DEFAULT[k] }));

  // Vista previa: solo con los campos de la tabla válidos.
  const tableErrors = validateLoan({ ...s, lender: 'x', account_id: 'x' });
  const previewBody: LoanPreviewRequest | null =
    Object.keys(tableErrors).length === 0
      ? {
          principal: Number(clean(s.principal)),
          annual_rate: Number(clean(s.annual_rate)),
          term_payments: Number(s.term_payments),
          frequency: s.frequency,
          vat_on_interest: s.vat_on_interest,
          first_payment_date: s.first_payment_date,
        }
      : null;
  const body = useDebounced(previewBody);
  const preview = useQuery({
    queryKey: ['loans', 'preview', body],
    queryFn: (ctx) => loansApi.preview(body!, { background: true, signal: ctx.signal }),
    enabled: body !== null,
    placeholderData: (prev) => prev,
    retry: false,
  });

  const save = useMutation({
    mutationFn: loansApi.create,
    onSuccess: async (d) => {
      await afterOperation(qc);
      onDone(`Préstamo registrado: ${d.lender}`);
      void navigate({ to: '/loans/$loanId', params: { loanId: d.id } });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateLoan(s);
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({
      kind: s.kind,
      lender: s.lender.trim(),
      principal: Number(clean(s.principal)),
      annual_rate: Number(clean(s.annual_rate)),
      term_payments: Number(s.term_payments),
      frequency: s.frequency,
      vat_on_interest: s.vat_on_interest,
      disbursement_date: s.disbursement_date,
      first_payment_date: s.first_payment_date,
      account_id: s.account_id,
      register_disbursement: s.register_disbursement,
      note: s.note.trim() || null,
    });
  }

  const p = preview.data;
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField
          label="Tipo"
          value={s.kind}
          onChange={(v) => setKind(v as LoanKind)}
          options={(Object.keys(LOAN_KIND_LABELS) as LoanKind[]).map((k) => ({ value: k, label: LOAN_KIND_LABELS[k] }))}
          placeholder="Elige el tipo"
        />
        <TextField label="¿Quién te prestó?" value={s.lender} onChange={set('lender')} error={errors.lender} maxLength={120} placeholder="Ej. BBVA, Tío Juan" />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <MoneyField label="Monto prestado" value={s.principal} onChange={set('principal')} error={errors.principal} />
        <Field label="Tasa anual (%)" error={errors.annual_rate} hint="Fija, sin IVA">
          {(a) => <Input {...a} className="num h-11 md:h-10" inputMode="decimal" autoComplete="off" placeholder="Ej. 24" value={s.annual_rate} onChange={(e) => set('annual_rate')(e.target.value)} />}
        </Field>
        <Field label="Número de pagos" error={errors.term_payments}>
          {(a) => <Input {...a} className="num h-11 md:h-10" inputMode="numeric" autoComplete="off" placeholder="Ej. 12" value={s.term_payments} onChange={(e) => set('term_payments')(e.target.value)} />}
        </Field>
      </div>
      <Segmented<LoanFrequency>
        legend="Frecuencia de pago"
        name="loan-frequency"
        value={s.frequency}
        onChange={set('frequency')}
        options={(Object.keys(LOAN_FREQUENCY_LABELS) as LoanFrequency[]).map((f) => ({ value: f, label: LOAN_FREQUENCY_LABELS[f] }))}
      />
      <div className="flex items-start gap-2">
        <Checkbox
          id="loan-vat"
          checked={s.vat_on_interest}
          onCheckedChange={(c) => {
            setVatTouched(true);
            set('vat_on_interest')(c === true);
          }}
        />
        <Label htmlFor="loan-vat" className="grid gap-1 leading-snug font-normal">
          <span className="font-medium">Cobra IVA sobre intereses (16 %)</span>
          <span className="text-[0.8125rem] text-muted-foreground">Los bancos lo cobran en préstamos personales, automotrices y de nómina; en hipotecas y préstamos informales, no.</span>
        </Label>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <DateField label="Fecha del desembolso" value={s.disbursement_date} onChange={set('disbursement_date')} error={errors.disbursement_date} />
        <DateField label="Fecha del primer pago" value={s.first_payment_date} onChange={set('first_payment_date')} error={errors.first_payment_date} />
      </div>
      <SelectField
        label="Cuenta de débito"
        value={s.account_id}
        onChange={set('account_id')}
        options={accounts.options}
        loading={accounts.loading}
        placeholder="Elige la cuenta"
        error={errors.account_id}
        hint="De aquí salen los pagos (y aquí entra el desembolso, si lo registras)."
      />
      <div className="flex items-start gap-2">
        <Checkbox id="loan-disb" checked={s.register_disbursement} onCheckedChange={(c) => set('register_disbursement')(c === true)} />
        <Label htmlFor="loan-disb" className="grid gap-1 leading-snug font-normal">
          <span className="font-medium">Registrar el desembolso como entrada a la cuenta</span>
          <span className="text-[0.8125rem] text-muted-foreground">Desmárcalo si el dinero ya está en tu saldo. No cuenta como ingreso.</span>
        </Label>
      </div>
      <TextField label="Nota (opcional)" value={s.note} onChange={set('note')} maxLength={500} />

      <section aria-label="Vista previa de la tabla" aria-live="polite" className="grid gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3">
        {!previewBody ? (
          <p className="text-sm text-muted-foreground">Completa monto, tasa, pagos y fecha del primer pago para ver la cuota.</p>
        ) : preview.isError ? (
          <p className="text-sm text-destructive">{errorMessage(preview.error)}</p>
        ) : !p ? (
          <p className="text-sm text-muted-foreground">Calculando…</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-[0.8125rem] text-muted-foreground">Cuota</dt>
                <dd className="num text-lg font-semibold">{fmt.money(p.payment)}</dd>
              </div>
              <div>
                <dt className="text-[0.8125rem] text-muted-foreground">Intereses</dt>
                <dd className="num font-medium">{fmt.money(p.total_interest)}</dd>
              </div>
              <div>
                <dt className="text-[0.8125rem] text-muted-foreground">IVA</dt>
                <dd className="num font-medium">{fmt.money(p.total_vat)}</dd>
              </div>
              <div>
                <dt className="text-[0.8125rem] text-muted-foreground">Total a pagar</dt>
                <dd className="num font-medium">{fmt.money(p.total_paid)}</dd>
              </div>
            </dl>
            <p className="num text-[0.8125rem] text-muted-foreground">
              {p.schedule.length} pagos del {dmy(p.schedule[0]!.due_date)} al {dmy(p.schedule.at(-1)!.due_date)}
              {p.schedule.at(-1)!.payment !== p.payment ? ` · el último es de ${fmt.money(p.schedule.at(-1)!.payment)} (redondeo)` : ''}
            </p>
          </>
        )}
      </section>

      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar préstamo" onCancel={onCancel} />
    </form>
  );
}
