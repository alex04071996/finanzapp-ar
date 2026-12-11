import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import type { Client, CreateJobRequest, IncomeCategory, Job, JobDetail, JobKind, UpdateJobRequest } from '@finanzapp/contracts';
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
import { jobsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation, clientsQuery, jobsQuery } from '@/lib/queries';
import { cn } from 'cn';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import {
  breakdownBody,
  breakdownPreview,
  clean,
  emptyBreakdown,
  KIND_OPTIONS,
  NEW_CLIENT,
  NO_CLIENT,
  originBody,
  paymentNet,
  sourceForKind,
  SOURCE_OPTIONS,
  suggestVat,
  validateJob,
  validatePayment,
  validateRefund,
  refundPreview,
  type RefundFormState,
  type BreakdownState,
  type ExpectedRow,
  type JobFormState,
  type PaymentFormState,
} from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — diálogos de ingresos extra: trabajo (alta y edición), cobro (con
// desglose de factura opcional y vista previa), venta de servicio (trabajo +
// cobro en un paso), cancelar, borrar cobro y clientes. Fase 11-2: tipo (servicio |
// artículo) y origen (texto libre con los ya usados como sugerencia) en el alta, la
// edición y el registro rápido de venta; sin costo (la mercancía ya es un gasto). Tras toda operación,
// afterOperation() refresca todo (Resumen, Estadísticas, proyección…).
// ─────────────────────────────────────────────────────────────────────────

function useJobOp<T>(fn: (v: T) => Promise<unknown>, onDone: (m: string) => void, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await afterOperation(qc);
      onDone(message);
    },
  });
}

// ── Cliente: sin cliente, uno existente o uno nuevo (se crea al guardar) ──
function ClientPicker({ value, name, onChange, onName, error, allowNew = true }: { value: string; name: string; onChange: (v: string) => void; onName: (v: string) => void; error?: string; allowNew?: boolean }) {
  const q = useQuery(clientsQuery());
  const options = [
    { value: NO_CLIENT, label: 'Sin cliente' },
    ...(q.data?.items ?? []).map((c) => ({ value: c.id, label: c.name })),
    ...(allowNew ? [{ value: NEW_CLIENT, label: 'Nuevo cliente…' }] : []),
  ];
  return (
    <div className="grid gap-3">
      <SelectField label="Cliente (opcional)" value={value || NO_CLIENT} onChange={(v) => onChange(v === NO_CLIENT ? '' : v)} options={options} loading={q.isPending} placeholder="Sin cliente" />
      {value === NEW_CLIENT && <TextField label="Nombre del cliente" value={name} onChange={onName} error={error} maxLength={100} placeholder="Ej. Despacho Uno" />}
    </div>
  );
}

const clientBody = (id: string, name: string): { client_id?: string | null; client_name?: string } =>
  id === NEW_CLIENT ? { client_name: name.trim() } : id ? { client_id: id } : {};

function CheckRow({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(c) => onChange(c === true)} className="mt-0.5" />
      <Label htmlFor={id} className="grid gap-1 leading-snug font-normal">
        <span className="font-medium">{label}</span>
        {hint && <span className="text-[0.8125rem] text-muted-foreground">{hint}</span>}
      </Label>
    </div>
  );
}

// ── Fase 11-2: tipo y origen ──
function KindField({ value, onChange, name }: { value: JobKind; onChange: (v: JobKind) => void; name: string }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">Tipo</legend>
      <div className="flex gap-2">
        {KIND_OPTIONS.map((o) => (
          <label
            key={o.value}
            className={cn(
              'inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-lg border px-3 text-sm font-medium whitespace-nowrap has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
              value === o.value ? 'border-transparent bg-primary text-primary-foreground' : 'border-control hover:bg-muted',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Origen libre con autocompletado de los ya usados (`origins` de la lista). */
export function OriginField({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const q = useQuery(jobsQuery());
  const origins = q.data?.origins ?? [];
  return (
    <Field label="Origen (opcional)" hint="Dónde se vendió: Mercado Libre, Facebook, en persona…">
      {(a) => (
        <>
          <Input {...a} value={value} onChange={(e) => onChange(e.target.value)} maxLength={60} list={`${id}-origins`} autoComplete="off" placeholder="Ej. Mercado Libre" className="h-10" />
          <datalist id={`${id}-origins`}>
            {origins.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  );
}

/** Cambiar el tipo mueve la fuente a la del tipo, salvo que el usuario ya la eligiera. */
function useKindSource(initialKind: JobKind, initialSource?: IncomeCategory) {
  const [kind, setKindRaw] = useState<JobKind>(initialKind);
  const [source, setSourceRaw] = useState<IncomeCategory>(initialSource ?? sourceForKind(initialKind));
  const [touched, setTouched] = useState(initialSource !== undefined);
  return {
    kind,
    source,
    setKind: (k: JobKind) => {
      setKindRaw(k);
      if (!touched) setSourceRaw(sourceForKind(k));
    },
    setSource: (v: IncomeCategory) => {
      setTouched(true);
      setSourceRaw(v);
    },
  };
}

// ── Alta y edición de un trabajo ──
export function JobFormDialog({ open, onOpenChange, job, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; job?: JobDetail; onSaved: (m: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{job ? `Editar: ${job.description}` : 'Nuevo trabajo o venta'}</DialogTitle>
          <DialogDescription>
            {job
              ? 'El monto acordado no puede quedar por debajo de lo ya cobrado.'
              : 'Lo que acordaste cobrar (con IVA si lleva factura). Registra los cobros cuando lleguen; la app no hace contabilidad fiscal ni lleva inventario.'}
          </DialogDescription>
        </DialogHeader>
        {open && <JobForm job={job} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function JobForm({ job, onCancel, onDone }: { job?: JobDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const many = (job?.expected_payments.length ?? 0) > 1;
  const ks = useKindSource(job?.kind ?? 'service', job?.income_category);
  const [s, setS] = useState<Omit<JobFormState, 'kind' | 'source'>>({
    description: job?.description ?? '',
    origin: job?.origin ?? '',
    clientId: job?.client?.id ?? '',
    clientName: '',
    agreed: job?.agreed_amount ?? '',
    invoiced: job?.invoiced ?? false,
    date: job?.date ?? today,
    note: job?.note ?? '',
    expected: many ? job!.expected_payments.map((e) => ({ date: e.due_date, amount: e.amount })) : [],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((p) => ({ ...p, [k]: v }));
  const full: JobFormState = { ...s, kind: ks.kind, source: ks.source };
  const expectedBody = () => (s.expected.length ? s.expected.map((r) => ({ due_date: r.date, amount: Number(clean(r.amount)) })) : undefined);
  const save = useJobOp(
    () => {
      if (job) {
        const body: UpdateJobRequest = {
          description: s.description.trim(),
          kind: ks.kind,
          origin: originBody(s.origin),
          agreed_amount: Number(clean(s.agreed)),
          invoiced: s.invoiced,
          income_category: ks.source,
          date: s.date,
          note: s.note.trim() || null,
          ...(s.clientId === NEW_CLIENT ? {} : { client_id: s.clientId || null }),
          ...(s.expected.length ? { expected_payments: expectedBody() } : {}),
        };
        return jobsApi.update(job.id, body);
      }
      const body: CreateJobRequest = {
        ...clientBody(s.clientId, s.clientName),
        description: s.description.trim(),
        kind: ks.kind,
        origin: originBody(s.origin),
        agreed_amount: Number(clean(s.agreed)),
        invoiced: s.invoiced,
        income_category: ks.source,
        date: s.date,
        note: s.note.trim() || null,
        expected_payments: expectedBody(),
      };
      return jobsApi.create(body);
    },
    onDone,
    job ? 'Cambios guardados' : `${ks.kind === 'item' ? 'Venta' : 'Trabajo'} registrado: ${s.description.trim()}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateJob(full);
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  const setRow = (i: number, r: Partial<ExpectedRow>) => set('expected', s.expected.map((x, k) => (k === i ? { ...x, ...r } : x)));
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <KindField value={ks.kind} onChange={ks.setKind} name="job-kind" />
      <TextField
        label={ks.kind === 'item' ? 'Qué vendiste' : 'Trabajo'}
        value={s.description}
        onChange={(v) => set('description', v)}
        error={errors.description}
        maxLength={255}
        placeholder={ks.kind === 'item' ? 'Ej. Bicicleta de montaña' : 'Ej. Diseño de sitio web'}
      />
      <OriginField id="job-origin" value={s.origin} onChange={(v) => set('origin', v)} />
      <ClientPicker value={s.clientId} name={s.clientName} onChange={(v) => set('clientId', v)} onName={(v) => set('clientName', v)} error={errors.client} allowNew={!job} />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Monto acordado" value={s.agreed} onChange={(v) => set('agreed', v)} error={errors.agreed} hint={s.invoiced ? 'Total de la factura (subtotal + IVA)' : undefined} />
        <DateField value={s.date} onChange={(v) => set('date', v)} error={errors.date} />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField label="Fuente del ingreso" value={ks.source} onChange={(v) => ks.setSource(v as IncomeCategory)} options={SOURCE_OPTIONS} placeholder="Fuente" />
        <div className="pt-7">
          <CheckRow id="job-invoiced" checked={s.invoiced} onChange={(v) => set('invoiced', v)} label="Con factura" hint="Al cobrar podrás anotar IVA y retenciones." />
        </div>
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Cobros esperados</legend>
        {s.expected.length === 0 ? (
          <p className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-muted-foreground">
            Uno por el total, el {dmy(s.date || today)}.
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => set('expected', [{ date: s.date || today, amount: clean(s.agreed) }, { date: '', amount: '' }])}
            >
              Dividir en varios cobros
            </Button>
          </p>
        ) : (
          <>
            <ul className="grid gap-2" aria-label="Cobros esperados">
              {s.expected.map((r, i) => (
                <li key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  <Input type="date" aria-label={`Fecha del cobro ${i + 1}`} value={r.date} onChange={(e) => setRow(i, { date: e.target.value })} className="h-10" />
                  <Input inputMode="decimal" aria-label={`Monto del cobro ${i + 1}`} placeholder="0.00" value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value })} className="num h-10" />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Quitar el cobro ${i + 1}`} onClick={() => set('expected', s.expected.filter((_, k) => k !== i))}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => set('expected', [...s.expected, { date: '', amount: '' }])}>
                <Plus aria-hidden="true" />
                Agregar cobro
              </Button>
              <span className="num text-[0.8125rem] text-muted-foreground">
                Suma: {fmt.money(s.expected.reduce((a, r) => a + (Number(clean(r.amount)) || 0), 0).toFixed(2))}
              </span>
            </div>
          </>
        )}
        {errors.expected && <p className="text-[0.8125rem] text-destructive">{errors.expected}</p>}
      </fieldset>
      <TextField label="Nota (opcional)" value={s.note} onChange={(v) => set('note', v)} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={job ? 'Guardar cambios' : 'Registrar trabajo'} onCancel={onCancel} />
    </form>
  );
}

// ── Desglose de la factura con vista previa ──
function BreakdownFields({ value, onChange, error }: { value: BreakdownState; onChange: (b: BreakdownState) => void; error?: string }) {
  const fmt = useFormatters();
  const [vatTouched, setVatTouched] = useState(Boolean(value.vat));
  const p = breakdownPreview(value);
  return (
    <div className="grid gap-3 rounded-lg border border-border p-3">
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <MoneyField label="Subtotal" value={value.subtotal} onChange={(v) => onChange({ ...value, subtotal: v, vat: vatTouched ? value.vat : suggestVat(v) })} />
        <MoneyField
          label="IVA trasladado"
          value={value.vat}
          onChange={(v) => {
            setVatTouched(true);
            onChange({ ...value, vat: v });
          }}
          hint={vatTouched ? undefined : '16 % del subtotal (corrígelo si es otro)'}
        />
        <MoneyField label="Retención de ISR" value={value.isr} onChange={(v) => onChange({ ...value, isr: v })} />
        <MoneyField label="Retención de IVA" value={value.vatWithheld} onChange={(v) => onChange({ ...value, vatWithheld: v })} />
      </div>
      {p && (
        <dl className="grid gap-1 text-sm" aria-label="Vista previa del cobro">
          <div className="flex justify-between gap-3">
            <dt>Neto que recibes</dt>
            <dd className="num font-semibold">{fmt.money(p.net)}</dd>
          </div>
          <div className="flex justify-between gap-3 text-muted-foreground">
            <dt>IVA neto por pagar (dato)</dt>
            <dd className="num">{fmt.money(p.vatPayable)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Ingreso en Estadísticas</dt>
            <dd className="num">{fmt.money(p.income)}</dd>
          </div>
        </dl>
      )}
      {error && <p className="text-[0.8125rem] text-destructive">{error}</p>}
    </div>
  );
}

function usePaymentState(today: string, accountId = ''): [PaymentFormState, (p: Partial<PaymentFormState>) => void] {
  const [s, setS] = useState<PaymentFormState>({ net: '', date: today, accountId, withBreakdown: false, breakdown: emptyBreakdown() });
  return [s, (p) => setS((x) => ({ ...x, ...p }))];
}

function AmountFields({ s, set, invoiced, errors }: { s: PaymentFormState; set: (p: Partial<PaymentFormState>) => void; invoiced: boolean; errors: Record<string, string> }) {
  const accounts = useAccountOptions();
  return (
    <>
      {invoiced && <CheckRow id="pay-breakdown" checked={s.withBreakdown} onChange={(v) => set({ withBreakdown: v })} label="Con desglose de factura" hint="Subtotal, IVA y retenciones; el neto se calcula." />}
      {s.withBreakdown ? (
        <BreakdownFields value={s.breakdown} onChange={(b) => set({ breakdown: b })} error={errors.breakdown} />
      ) : (
        <MoneyField label="Neto recibido" value={s.net} onChange={(v) => set({ net: v })} error={errors.net} autoFocus />
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <DateField value={s.date} onChange={(v) => set({ date: v })} error={errors.date} />
        <SelectField label="Cuenta destino" value={s.accountId} onChange={(v) => set({ accountId: v })} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      </div>
    </>
  );
}

// ── Registrar cobro de un trabajo abierto ──
export function PaymentDialog({ job, onOpenChange, onSaved }: { job: Job | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={job !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Registrar cobro: {job?.description}</DialogTitle>
          <DialogDescription>Lo que te pagaron entra a la cuenta como ingreso de la fuente del trabajo.</DialogDescription>
        </DialogHeader>
        {job && <PaymentForm job={job} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({ job, onCancel, onDone }: { job: Job; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const [s, set] = usePaymentState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useJobOp(
    () => jobsApi.addPayment(job.id, { account_id: s.accountId, date: s.date, net_amount: paymentNet(s), breakdown: s.withBreakdown ? breakdownBody(s.breakdown) : null }),
    onDone,
    `Cobro registrado: ${job.description}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validatePayment(s, today, job.receivable);
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <p className="num text-sm">
        Por cobrar: <span className="font-semibold">{fmt.money(job.receivable)}</span> de {fmt.money(job.agreed_amount)}
        {job.next_expected ? ` · próximo esperado ${dmy(job.next_expected.due_date)}` : ''}
      </p>
      <AmountFields s={s} set={set} invoiced={job.invoiced} errors={errors} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar cobro" onCancel={onCancel} />
    </form>
  );
}

// ── Fase 12-1: devolución de un trabajo o venta cobrado (total o parcial) ──
export function RefundDialog({ job, onOpenChange, onSaved }: { job: JobDetail | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={job !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Registrar devolución: {job?.description}</DialogTitle>
          <DialogDescription>
            El dinero sale de la cuenta y resta del ingreso de esta fuente en el mes de la devolución (los meses anteriores no cambian). No es un gasto.
          </DialogDescription>
        </DialogHeader>
        {job && <RefundForm job={job} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function RefundForm({ job, onCancel, onDone }: { job: JobDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const accounts = useAccountOptions();
  const refundable = job.refundable ?? '0.00';
  const [s, setS] = useState<RefundFormState>({ amount: refundable, date: today, accountId: job.payments[0]?.account.archived === false ? job.payments[0].account.id : '', note: '' });
  const set = (p: Partial<RefundFormState>) => setS((x) => ({ ...x, ...p }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const preview = refundPreview(job, s.amount);
  const save = useJobOp(
    () => jobsApi.addRefund(job.id, { account_id: s.accountId, date: s.date, amount: Number(clean(s.amount)), note: s.note.trim() || null }),
    onDone,
    `Devolución registrada: ${job.description}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateRefund(s, today, refundable, job.date);
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <p className="num text-sm">
        Recibido: {fmt.money(job.received)} · ya devuelto {fmt.money(job.refunded ?? '0')} · queda por devolver{' '}
        <span className="font-semibold">{fmt.money(refundable)}</span>
      </p>
      <MoneyField label="Monto devuelto" value={s.amount} onChange={(v) => set({ amount: v })} error={errors.amount} autoFocus />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <DateField value={s.date} onChange={(v) => set({ date: v })} error={errors.date} />
        <SelectField label="Cuenta de la que sale" value={s.accountId} onChange={(v) => set({ accountId: v })} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      </div>
      <TextField label="Nota (opcional)" value={s.note} onChange={(v) => set({ note: v })} maxLength={255} error={errors.note} placeholder="p. ej., llegó dañado" />
      {preview && (
        <p className="num text-[0.8125rem] text-muted-foreground">
          Resta del ingreso {fmt.money(preview.income)}
          {job.invoiced ? ` · IVA de la devolución ${fmt.money(preview.vat)} (solo como dato; sin contabilidad fiscal)` : ''}
        </p>
      )}
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar devolución" onCancel={onCancel} />
    </form>
  );
}

// ── Registro rápido de venta (servicio o artículo): trabajo + cobro en un paso ──
export function QuickSaleDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Registro rápido de venta</DialogTitle>
          <DialogDescription>Lo que vendiste y lo que te pagaron, en un paso: queda cobrado. Si compraste la mercancía, ese gasto ya está registrado: lígalo después para ver la ganancia.</DialogDescription>
        </DialogHeader>
        {open && <QuickSaleForm onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function QuickSaleForm({ onCancel, onDone }: { onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const [s, set] = usePaymentState(today);
  const [description, setDescription] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [invoiced, setInvoiced] = useState(false);
  const ks = useKindSource('service');
  const [origin, setOrigin] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useJobOp(
    () =>
      jobsApi.quickSale({
        ...clientBody(clientId, clientName),
        description: description.trim(),
        kind: ks.kind,
        origin: originBody(origin),
        account_id: s.accountId,
        date: s.date,
        net_amount: paymentNet(s),
        invoiced,
        breakdown: invoiced && s.withBreakdown ? breakdownBody(s.breakdown) : null,
        income_category: ks.source,
      }),
    onDone,
    `Venta registrada: ${description.trim()}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validatePayment({ ...s, withBreakdown: invoiced && s.withBreakdown }, today);
    if (!description.trim()) errs.description = ks.kind === 'item' ? 'Describe el artículo' : 'Describe el servicio';
    if (clientId === NEW_CLIENT && !clientName.trim()) errs.client = 'Escribe el nombre del cliente';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <KindField value={ks.kind} onChange={ks.setKind} name="quick-kind" />
      <TextField
        label="Qué vendiste"
        value={description}
        onChange={setDescription}
        error={errors.description}
        maxLength={255}
        placeholder={ks.kind === 'item' ? 'Ej. Audífonos' : 'Ej. Reparación de laptop'}
      />
      <OriginField id="quick-origin" value={origin} onChange={setOrigin} />
      <ClientPicker value={clientId} name={clientName} onChange={setClientId} onName={setClientName} error={errors.client} />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField label="Fuente del ingreso" value={ks.source} onChange={(v) => ks.setSource(v as IncomeCategory)} options={SOURCE_OPTIONS} placeholder="Fuente" />
        <div className="pt-7">
          <CheckRow id="quick-invoiced" checked={invoiced} onChange={setInvoiced} label="Con factura" />
        </div>
      </div>
      <AmountFields s={{ ...s, withBreakdown: invoiced && s.withBreakdown }} set={set} invoiced={invoiced} errors={errors} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar venta" onCancel={onCancel} />
    </form>
  );
}

// ── Fase 11-2: corregir tipo y origen de un trabajo o venta ya cobrado o cancelado ──
export function JobLabelsDialog({ job, onOpenChange, onSaved }: { job: JobDetail | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={job !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Tipo y origen: {job?.description}</DialogTitle>
          <DialogDescription>Ya no está abierto: solo se corrigen el tipo y el origen. Montos y cobros no cambian.</DialogDescription>
        </DialogHeader>
        {job && <JobLabelsForm job={job} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function JobLabelsForm({ job, onCancel, onDone }: { job: JobDetail; onCancel: () => void; onDone: (m: string) => void }) {
  const [kind, setKind] = useState<JobKind>(job.kind ?? 'service');
  const [origin, setOrigin] = useState(job.origin ?? '');
  const save = useJobOp(() => jobsApi.update(job.id, { kind, origin: originBody(origin) }), onDone, 'Tipo y origen guardados');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!save.isPending) save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <KindField value={kind} onChange={setKind} name="labels-kind" />
      <OriginField id="labels-origin" value={origin} onChange={setOrigin} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Guardar" onCancel={onCancel} />
    </form>
  );
}

// ── Confirmaciones: cancelar trabajo, borrar trabajo, borrar cobro, borrar cliente ──
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busyLabel,
  withNote,
  onConfirm,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel: string;
  withNote?: boolean;
  onConfirm: (note: string) => Promise<unknown>;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const op = useMutation({
    mutationFn: () => onConfirm(note.trim()),
    onSuccess: async () => {
      await afterOperation(qc);
      setNote('');
      onOpenChange(false);
    },
  });
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !op.isPending) {
          onOpenChange(false);
          op.reset();
          setNote('');
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {withNote && <TextField label="Motivo (opcional)" value={note} onChange={setNote} maxLength={200} />}
        {op.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(op.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={op.isPending}>Volver</AlertDialogCancel>
          <Button variant="destructive" className="aria-disabled:opacity-70" aria-disabled={op.isPending || undefined} onClick={() => !op.isPending && op.mutate()}>
            {op.isPending ? busyLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Cliente: alta y edición ──
export function ClientFormDialog({ open, client, onOpenChange, onSaved }: { open: boolean; client?: Client; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{client ? `Editar: ${client.name}` : 'Nuevo cliente'}</DialogTitle>
          <DialogDescription>Solo el nombre es obligatorio. No se piden datos personales.</DialogDescription>
        </DialogHeader>
        {open && <ClientForm client={client} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function ClientForm({ client, onCancel, onDone }: { client?: Client; onCancel: () => void; onDone: (m: string) => void }) {
  const [name, setName] = useState(client?.name ?? '');
  const [note, setNote] = useState(client?.note ?? '');
  const [error, setError] = useState('');
  const save = useJobOp(
    () => (client ? jobsApi.updateClient(client.id, { name: name.trim(), note: note.trim() || null }) : jobsApi.createClient({ name: name.trim(), note: note.trim() || null })),
    onDone,
    client ? 'Cliente actualizado' : `Cliente registrado: ${name.trim()}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    setError(name.trim() ? '' : 'Escribe el nombre');
    if (!name.trim() || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <TextField label="Nombre" value={name} onChange={setName} error={error} maxLength={100} />
      <Field label="Nota (opcional)">{(a) => <Input {...a} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="h-10" />}</Field>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={client ? 'Guardar cambios' : 'Registrar cliente'} onCancel={onCancel} />
    </form>
  );
}
