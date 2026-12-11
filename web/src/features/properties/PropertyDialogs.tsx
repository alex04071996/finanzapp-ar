import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CircleAlert } from 'lucide-react';
import type { Property, PropertyDetailResponse, PropertyType, RentalContract, ValuationSource } from '@finanzapp/contracts';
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
import { Label } from '@/components/ui/label';
import { propertiesApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation, loansQuery } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import { Input } from '@/components/ui/input';
import {
  contractBody,
  createBody,
  emptyContractForm,
  emptyPropertyForm,
  formFromProperty,
  isDate,
  money,
  okMoney,
  PROPERTY_TYPES,
  propertyTypeLabel,
  validateContractForm,
  validatePropertyForm,
  VALUATION_SOURCES,
  valuationSourceLabel,
  type ContractFormState,
  type PropertyFormState,
} from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — diálogos de inmuebles. Compra, venta y depósitos NO son ingreso
// ni gasto; la renta es un depósito "Rentas" que se confirma (Recurrentes o el
// teléfono). Vender y devolver el depósito piden confirmación (no se deshacen).
// ─────────────────────────────────────────────────────────────────────────

function useOp<T, R>(fn: (v: T) => Promise<R>, onDone: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      await afterOperation(qc);
      onDone(r);
    },
  });
}

function ConfirmButtons({ busy, onBack, onConfirm, label = 'Confirmar' }: { busy: boolean; onBack: () => void; onConfirm: () => void; label?: string }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" size="lg" className="h-11 md:h-10" onClick={onBack} disabled={busy}>
        Corregir
      </Button>
      <Button
        type="button"
        size="lg"
        className="h-11 min-w-32 md:h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
        aria-disabled={busy || undefined}
        onClick={() => !busy && onConfirm()}
      >
        {busy ? 'Registrando…' : label}
      </Button>
    </div>
  );
}

function Shell({ open, onOpenChange, title, description, children, wide = false }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-h-[92vh] overflow-y-auto ${wide ? 'sm:max-w-xl' : 'sm:max-w-lg'}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && children}
      </DialogContent>
    </Dialog>
  );
}

// ── Alta / edición ──────────────────────────────────────────────────────
export function PropertyFormDialog({ open, onOpenChange, property, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; property?: Property; onSaved: (m: string) => void }) {
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={property ? `Editar: ${property.name}` : 'Nuevo inmueble'}
      description={
        property
          ? 'Solo los datos descriptivos: el valor cambia con un avalúo nuevo.'
          : 'Su valor entra a tu patrimonio total (no a la posición neta). La compra no es gasto.'
      }
    >
      <PropertyForm property={property} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />
    </Shell>
  );
}

function PropertyForm({ property, onCancel, onDone }: { property?: Property; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const navigate = useNavigate();
  const accounts = useAccountOptions();
  const [s, setS] = useState<PropertyFormState>(() => (property ? formFromProperty(property) : emptyPropertyForm(today)));
  const [errors, setErrors] = useState<ReturnType<typeof validatePropertyForm>>({});
  const set = <K extends keyof PropertyFormState>(k: K) => (v: PropertyFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  const save = useOp(
    () =>
      property
        ? propertiesApi.update(property.id, { name: s.name.trim(), type: s.type, location: s.location.trim() || null, note: s.note.trim() || null })
        : propertiesApi.create(createBody(s)),
    (r: PropertyDetailResponse) => {
      onDone(property ? 'Inmueble actualizado' : `Inmueble registrado: ${r.property.name}`);
      if (!property) void navigate({ to: '/investments/properties/$propertyId', params: { propertyId: r.property.id } });
    },
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validatePropertyForm(s, today, Boolean(property));
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField label="Nombre" value={s.name} onChange={set('name')} error={errors.name} maxLength={120} placeholder="Ej. Depa Narvarte" />
        <SelectField
          label="Tipo"
          value={s.type}
          onChange={(v) => set('type')(v as PropertyType)}
          options={PROPERTY_TYPES.map((t) => ({ value: t, label: propertyTypeLabel(t) }))}
          placeholder="Elige el tipo"
        />
      </div>
      <TextField label="Ubicación (opcional)" value={s.location} onChange={set('location')} maxLength={255} placeholder="Colonia, ciudad" />
      {!property && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <DateField label="Fecha de compra" value={s.purchase_date} onChange={set('purchase_date')} error={errors.purchase_date} />
            <MoneyField label="Precio de compra" value={s.purchase_price} onChange={set('purchase_price')} error={errors.purchase_price} />
          </div>
          <fieldset className="grid gap-4 rounded-lg border border-border px-4 py-3">
            <legend className="px-1 text-sm font-semibold">Avalúo inicial</legend>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <MoneyField label="Valor" value={s.valuation} onChange={set('valuation')} error={errors.valuation} hint="Es el valor vigente hasta el siguiente avalúo." />
              <DateField label="Fecha (opcional)" value={s.valuation_date} onChange={set('valuation_date')} error={errors.valuation_date} />
            </div>
            <Segmented<ValuationSource>
              legend="Fuente"
              name="valuation-source"
              value={s.valuation_source}
              onChange={set('valuation_source')}
              options={VALUATION_SOURCES.map((v) => ({ value: v, label: valuationSourceLabel(v) }))}
            />
            <p className="text-[0.8125rem] text-muted-foreground">Sin fecha se toma la de compra. El monto del crédito es independiente del avalúo.</p>
          </fieldset>
          <div className="flex items-start gap-2">
            <Checkbox id="prop-outflow" checked={s.record_outflow} onCheckedChange={(c) => set('record_outflow')(c === true)} />
            <Label htmlFor="prop-outflow" className="grid gap-1 leading-snug font-normal">
              <span className="font-medium">Registrar la salida de una cuenta (enganche o pago)</span>
              <span className="text-[0.8125rem] text-muted-foreground">Déjalo sin marcar si el dinero ya no está en tus cuentas. No cuenta como gasto.</span>
            </Label>
          </div>
          {s.record_outflow && (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <MoneyField label="Monto que sale" value={s.outflow_amount} onChange={set('outflow_amount')} error={errors.outflow_amount} />
              <SelectField label="Cuenta" value={s.outflow_account_id} onChange={set('outflow_account_id')} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.outflow_account_id} />
            </div>
          )}
        </>
      )}
      <TextField label="Nota (opcional)" value={s.note} onChange={set('note')} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={property ? 'Guardar cambios' : 'Registrar inmueble'} onCancel={onCancel} />
    </form>
  );
}

// ── Nuevo avalúo ────────────────────────────────────────────────────────
export function ValuationDialog({ property, onOpenChange, onSaved }: { property: Property | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  const today = useToday();
  const [date, setDate] = useState(today);
  const [value, setValue] = useState('');
  const [source, setSource] = useState<ValuationSource>('appraisal');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(() => propertiesApi.addValuation(property!.id, { date, value: money(value), source, note: note.trim() || null }), () => (onOpenChange(false), onSaved('Avalúo registrado')));
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    else if (property && date < property.purchase_date) errs.date = `No antes de la compra (${dmy(property.purchase_date)})`;
    if (!okMoney(value)) errs.value = 'Monto mayor a 0 con máximo 2 decimales';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <Shell open={property !== null} onOpenChange={onOpenChange} title={`Nuevo avalúo: ${property?.name ?? ''}`} description="El más reciente es el valor vigente del inmueble.">
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <MoneyField label="Valor" value={value} onChange={setValue} error={errors.value} autoFocus />
          <DateField value={date} onChange={setDate} error={errors.date} />
        </div>
        <Segmented<ValuationSource> legend="Fuente" name="new-valuation-source" value={source} onChange={setSource} options={VALUATION_SOURCES.map((v) => ({ value: v, label: valuationSourceLabel(v) }))} />
        <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={255} />
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <FormActions busy={save.isPending} submitLabel="Registrar avalúo" onCancel={() => onOpenChange(false)} />
      </form>
    </Shell>
  );
}

// ── Vincular un préstamo recibido (hipoteca) ────────────────────────────
export function LinkLoanDialog({ property, onOpenChange, onSaved }: { property: Property | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  const fmt = useFormatters();
  const loans = useQuery({ ...loansQuery(), enabled: property !== null });
  const [loanId, setLoanId] = useState('');
  const [error, setError] = useState('');
  const options = (loans.data?.items ?? [])
    .filter((l) => l.status === 'active' && l.property_id !== property?.id)
    .map((l) => ({ value: l.id, label: l.property_id ? `${l.lender} (ligado a otro inmueble)` : l.lender, detail: fmt.money(l.outstanding) }));
  const save = useOp(() => propertiesApi.linkLoan(loanId, { property_id: property!.id }), () => (onOpenChange(false), onSaved('Préstamo vinculado')));
  return (
    <Shell open={property !== null} onOpenChange={onOpenChange} title={`Vincular préstamo: ${property?.name ?? ''}`} description="Su saldo se resta del valor vigente para calcular tu capital en el inmueble.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!loanId) return setError('Elige el préstamo');
          setError('');
          if (!save.isPending) save.mutate(undefined);
        }}
        className="grid gap-4"
        noValidate
      >
        <SelectField
          label="Préstamo recibido"
          value={loanId}
          onChange={setLoanId}
          options={options}
          loading={loans.isPending}
          placeholder={options.length ? 'Elige el préstamo' : 'No hay préstamos activos por vincular'}
          error={error || undefined}
        />
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <FormActions busy={save.isPending} submitLabel="Vincular" onCancel={() => onOpenChange(false)} />
      </form>
    </Shell>
  );
}

// ── Contrato de renta (alta / edición) ──────────────────────────────────
export function ContractFormDialog({
  property,
  contract,
  onOpenChange,
  onSaved,
}: {
  property: Property | null;
  contract?: RentalContract | null;
  onOpenChange: (o: boolean) => void;
  onSaved: (m: string) => void;
}) {
  return (
    <Shell
      open={property !== null}
      onOpenChange={onOpenChange}
      wide
      title={contract ? `Editar contrato: ${contract.tenant}` : `Nuevo contrato: ${property?.name ?? ''}`}
      description={
        contract
          ? 'El monto y el fin rigen para lo que sigue: las rentas ya cobradas no cambian.'
          : 'Cada mes, el día de pago, la renta queda por confirmar (nunca se registra sola). Es un ingreso «Rentas» en la cuenta que elijas.'
      }
    >
      {property && <ContractForm property={property} contract={contract ?? undefined} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function ContractForm({ property, contract, onCancel, onDone }: { property: Property; contract?: RentalContract; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const accounts = useAccountOptions();
  const [s, setS] = useState<ContractFormState>(() =>
    contract
      ? { ...emptyContractForm(today), tenant: contract.tenant, amount: contract.amount, end_date: contract.end_date ?? '', note: contract.note ?? '', start_date: contract.start_date }
      : emptyContractForm(today),
  );
  const [errors, setErrors] = useState<ReturnType<typeof validateContractForm>>({});
  const set = <K extends keyof ContractFormState>(k: K) => (v: ContractFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  const save = useOp(
    () =>
      contract
        ? propertiesApi.updateContract(contract.id, { tenant: s.tenant.trim(), amount: money(s.amount), end_date: s.end_date || null, note: s.note.trim() || null })
        : propertiesApi.createContract(property.id, contractBody(s)),
    () => onDone(contract ? 'Contrato actualizado' : 'Contrato registrado'),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateContractForm(s, Boolean(contract));
    if (contract && s.end_date && s.end_date < contract.start_date) errs.end_date = `Posterior al inicio (${dmy(contract.start_date)})`;
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField label="Inquilino" value={s.tenant} onChange={set('tenant')} error={errors.tenant} maxLength={120} />
        <MoneyField label="Renta mensual" value={s.amount} onChange={set('amount')} error={errors.amount} />
      </div>
      {!contract && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="Día de pago" error={errors.payment_day} hint="Si el mes no tiene ese día, el último.">
              {(a) => <Input {...a} className="h-11 md:h-10 num" inputMode="numeric" autoComplete="off" value={s.payment_day} onChange={(e) => set('payment_day')(e.target.value)} />}
            </Field>
            <SelectField label="Cuenta donde la cobras" value={s.account_id} onChange={set('account_id')} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account_id} />
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <DateField label="Inicio" value={s.start_date} onChange={set('start_date')} error={errors.start_date} />
            <DateField label="Fin (opcional)" value={s.end_date} onChange={set('end_date')} error={errors.end_date} />
          </div>
          <MoneyField label="Depósito en garantía pactado (opcional)" value={s.deposit_amount} onChange={set('deposit_amount')} error={errors.deposit_amount} hint="Regístralo como recibido cuando llegue: no es ingreso, queda por devolver." />
        </>
      )}
      {contract && <DateField label="Fin (opcional)" value={s.end_date} onChange={set('end_date')} error={errors.end_date} />}
      <TextField label="Nota (opcional)" value={s.note} onChange={set('note')} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={contract ? 'Guardar cambios' : 'Registrar contrato'} onCancel={onCancel} />
    </form>
  );
}

// ── Terminar contrato ───────────────────────────────────────────────────
export function EndContractDialog({ contract, onOpenChange, onSaved }: { contract: RentalContract | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  const today = useToday();
  const [date, setDate] = useState(today);
  const [error, setError] = useState('');
  const save = useOp(() => propertiesApi.endContract(contract!.id, { date }), () => (onOpenChange(false), onSaved('Contrato terminado')));
  return (
    <Shell open={contract !== null} onOpenChange={onOpenChange} title={`Terminar contrato: ${contract?.tenant ?? ''}`} description="Dejan de generarse rentas después de esta fecha; las anteriores por confirmar siguen pendientes.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const err = !isDate(date) || date > today ? 'Fecha de hoy o anterior' : contract && date < contract.start_date ? `No antes del inicio (${dmy(contract.start_date)})` : '';
          setError(err);
          if (!err && !save.isPending) save.mutate(undefined);
        }}
        className="grid gap-4"
        noValidate
      >
        <DateField label="Fecha de fin" value={date} onChange={setDate} error={error || undefined} />
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <FormActions busy={save.isPending} submitLabel="Terminar contrato" onCancel={() => onOpenChange(false)} />
      </form>
    </Shell>
  );
}

// ── Depósito en garantía: recibir ───────────────────────────────────────
export function ReceiveDepositDialog({ contract, onOpenChange, onSaved }: { contract: RentalContract | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell open={contract !== null} onOpenChange={onOpenChange} title={`Depósito en garantía: ${contract?.tenant ?? ''}`} description="Entra a tu cuenta pero NO es ingreso: queda por devolver y se resta de tu patrimonio total.">
      {contract && <ReceiveForm contract={contract} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function ReceiveForm({ contract, onCancel, onDone }: { contract: RentalContract; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const accounts = useAccountOptions();
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(contract.deposit.amount ?? '');
  const [accountId, setAccountId] = useState(contract.account.archived ? '' : contract.account.id);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(() => propertiesApi.receiveDeposit(contract.id, { date, amount: money(amount), account_id: accountId }), () => onDone('Depósito en garantía registrado'));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const errs: Record<string, string> = {};
        if (!okMoney(amount)) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
        if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
        if (!accountId) errs.account = 'Elige la cuenta';
        setErrors(errs);
        if (!Object.keys(errs).length && !save.isPending) save.mutate(undefined);
      }}
      className="grid gap-4"
      noValidate
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Monto recibido" value={amount} onChange={setAmount} error={errors.amount} autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <SelectField label="Cuenta" value={accountId} onChange={setAccountId} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar depósito" onCancel={onCancel} />
    </form>
  );
}

// ── Depósito en garantía: devolver (con confirmación) ───────────────────
export function ReturnDepositDialog({ contract, onOpenChange, onSaved }: { contract: RentalContract | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell open={contract !== null} onOpenChange={onOpenChange} title={`Devolver depósito: ${contract?.tenant ?? ''}`} description="Devuelve todo o parte. Lo que retengas (daños, adeudos) cuenta como ingreso «Rentas».">
      {contract && <ReturnForm contract={contract} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function ReturnForm({ contract, onCancel, onDone }: { contract: RentalContract; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const accounts = useAccountOptions();
  const received = Number(contract.deposit.received ?? 0);
  const [date, setDate] = useState(today);
  const [returned, setReturned] = useState(contract.deposit.received ?? '');
  const [accountId, setAccountId] = useState(contract.account.archived ? '' : contract.account.id);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const save = useOp(() => propertiesApi.returnDeposit(contract.id, { date, returned: money(returned), account_id: accountId }), () => onDone('Depósito devuelto'));
  const retained = Math.max(0, Math.round((received - money(returned || '0')) * 100) / 100);
  if (confirming) {
    return (
      <div className="grid gap-4">
        <ul className="num grid gap-1.5 text-sm" aria-label="Lo que se registrará">
          <li>Sale de tu cuenta: {fmt.money(money(returned))} (no es gasto)</li>
          {retained > 0 && <li>Retenido: {fmt.money(retained)} (cuenta como ingreso «Rentas»)</li>}
          <li>Queda por devolver: {fmt.money(0)}</li>
        </ul>
        <p className="text-[0.8125rem] text-muted-foreground">Una vez registrada, la devolución no se puede deshacer.</p>
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <ConfirmButtons busy={save.isPending} onBack={() => setConfirming(false)} onConfirm={() => save.mutate(undefined)} />
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const errs: Record<string, string> = {};
        if (!okMoney(returned, true)) errs.returned = 'Monto de 0 o más con máximo 2 decimales';
        else if (money(returned) > received) errs.returned = `No más de lo recibido (${fmt.money(received)})`;
        if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
        else if (contract.deposit.received_at && date < contract.deposit.received_at) errs.date = `No antes de recibirlo (${dmy(contract.deposit.received_at)})`;
        if (!accountId) errs.account = 'Elige la cuenta';
        setErrors(errs);
        if (!Object.keys(errs).length) setConfirming(true);
      }}
      className="grid gap-4"
      noValidate
    >
      <p className="num text-sm text-muted-foreground">Recibido: {fmt.money(received)}</p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Monto que devuelves" value={returned} onChange={setReturned} error={errors.returned} autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <SelectField label="Cuenta" value={accountId} onChange={setAccountId} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      <FormActions busy={false} submitLabel="Revisar" onCancel={onCancel} />
    </form>
  );
}

// ── Vender (con confirmación; no se deshace) ────────────────────────────
export function SellDialog({ property, onOpenChange, onSaved }: { property: Property | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell open={property !== null} onOpenChange={onOpenChange} title={`Marcar vendido: ${property?.name ?? ''}`} description="El dinero entra a la cuenta que elijas; no es ingreso (cambias un activo por efectivo).">
      {property && <SellForm property={property} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function SellForm({ property, onCancel, onDone }: { property: Property; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const accounts = useAccountOptions();
  const [date, setDate] = useState(today);
  const [price, setPrice] = useState('');
  const [accountId, setAccountId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const save = useOp(() => propertiesApi.sell(property.id, { date, price: money(price), account_id: accountId }), () => onDone(`Venta registrada: ${property.name}`));
  const gain = money(price || '0') - Number(property.purchase_price);
  const account = accounts.options.find((o) => o.value === accountId)?.label ?? '';
  if (confirming) {
    return (
      <div className="grid gap-4">
        <ul className="num grid gap-1.5 text-sm" aria-label="Lo que se registrará">
          <li>
            Entra a <strong>{account}</strong>: {fmt.money(money(price))} (no es ingreso)
          </li>
          <li className={gain < 0 ? 'flex items-center gap-1.5 text-negative' : ''}>
            {gain < 0 && <CircleAlert className="size-4" aria-hidden="true" />}
            {gain < 0 ? 'Pérdida' : 'Ganancia'} informativa: {fmt.signedMoney(gain)} (venta − compra de {fmt.money(property.purchase_price)})
          </li>
          {property.active_contract && <li>Se termina el contrato con {property.active_contract.tenant}.</li>}
          {Number(property.loans_outstanding) > 0 && <li>Los préstamos vinculados siguen hasta que los liquides.</li>}
          {Number(property.deposits_held) > 0 && <li>El depósito en garantía sigue por devolver.</li>}
        </ul>
        <p className="text-[0.8125rem] text-muted-foreground">La venta no se puede deshacer.</p>
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <ConfirmButtons busy={save.isPending} onBack={() => setConfirming(false)} onConfirm={() => save.mutate(undefined)} label="Marcar vendido" />
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const errs: Record<string, string> = {};
        if (!okMoney(price)) errs.price = 'Monto mayor a 0 con máximo 2 decimales';
        if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
        else if (date < property.purchase_date) errs.date = `No antes de la compra (${dmy(property.purchase_date)})`;
        if (!accountId) errs.account = 'Elige la cuenta';
        setErrors(errs);
        if (!Object.keys(errs).length) setConfirming(true);
      }}
      className="grid gap-4"
      noValidate
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField label="Precio de venta" value={price} onChange={setPrice} error={errors.price} autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <SelectField label="Cuenta destino" value={accountId} onChange={setAccountId} options={accounts.options} loading={accounts.loading} placeholder="Elige la cuenta" error={errors.account} />
      <FormActions busy={false} submitLabel="Revisar" onCancel={onCancel} />
    </form>
  );
}

// ── Borrar (solo sin historia) ──────────────────────────────────────────
export function DeletePropertyDialog({ property, onOpenChange, onDeleted }: { property: Property | null; onOpenChange: (o: boolean) => void; onDeleted: (m: string) => void }) {
  const navigate = useNavigate();
  const del = useOp(
    (p: Property) => propertiesApi.remove(p.id),
    () => {
      onDeleted(`Inmueble borrado: ${property?.name ?? ''}`);
      void navigate({ to: '/investments', search: { tab: 'properties' } });
    },
  );
  return (
    <AlertDialog
      open={property !== null}
      onOpenChange={(o) => {
        if (!o && !del.isPending) {
          onOpenChange(false);
          del.reset();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Borrar {property?.name}?</AlertDialogTitle>
          <AlertDialogDescription>No tiene historia (solo el avalúo inicial), así que se borra por completo.</AlertDialogDescription>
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
            onClick={() => property && !del.isPending && del.mutate(property, { onSuccess: () => onOpenChange(false) })}
          >
            {del.isPending ? 'Borrando…' : 'Borrar'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Desvincular un préstamo (sin confirmación extra: se vuelve a vincular igual). */
export function useUnlinkLoan(onDone: (m: string) => void) {
  return useOp((loanId: string) => propertiesApi.linkLoan(loanId, { property_id: null }), () => onDone('Préstamo desvinculado'));
}
