import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AccountType, DebitAccountOverview, InvestmentConfig, PaymentFrequency } from '@finanzapp/contracts';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField } from '@/features/movements/forms/fields';
import { useSaveMovement } from '@/features/movements/forms/useSaveMovement';
import { monthYears } from '@/features/movements/search';
import { debitApi } from '@/lib/api/endpoints';
import { saveBlob } from '@/lib/api/client';
import { errorMessage } from '@/lib/api/errors';
import { useToday } from '@/lib/dates';
import { capitalize, monthName } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import {
  ACCOUNT_NAME_MAX,
  accountFormFrom,
  CAP_NOTE,
  FREQUENCY_OPTIONS,
  statementRange,
  validateAccountCreate,
  validateAccountEdit,
  validateSubConfig,
  type AccountField,
  type AccountFormState,
  type StatementPreset,
  type SubConfigField,
  type SubConfigState,
} from './logic';

export interface AccountBasics {
  id: string;
  name: string;
  type: AccountType;
  investment_config: InvestmentConfig | null;
}

// Grupo de opciones como botones segmentados (radio nativo, foco visible).
export function Segmented<T extends string>({
  legend,
  value,
  options,
  onChange,
  name,
}: {
  legend: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  name: string;
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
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

function RateField({ value, onChange, error, label = 'Tasa anual' }: { value: string; onChange: (v: string) => void; error?: string; label?: string }) {
  return (
    <Field label={label} error={error}>
      {(a) => (
        <div className="relative">
          <Input
            {...a}
            className="num h-10 w-full pr-9"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Ej. 10.5"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            %
          </span>
        </div>
      )}
    </Field>
  );
}

function WeekdaysSwitch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg border border-border px-3">
      <Label htmlFor={id} className="cursor-pointer">
        Solo días hábiles
        <span className="block text-[0.8125rem] font-normal text-muted-foreground">Sin rendimientos en fin de semana</span>
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

// ── Crear o editar una cuenta (mismos campos que el móvil; el tipo no se cambia al editar) ──
export function AccountFormDialog({
  open,
  onOpenChange,
  account,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  account?: AccountBasics;
  onSaved?: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{account ? `Editar ${account.name}` : 'Nueva cuenta'}</DialogTitle>
          <DialogDescription>
            {account ? 'El tipo de cuenta no se puede cambiar.' : 'Efectivo para el día a día; inversión si genera rendimientos.'}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AccountForm
            account={account}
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

function AccountForm({ account, onCancel, onDone }: { account?: AccountBasics; onCancel: () => void; onDone: (m: string) => void }) {
  const [s, setS] = useState<AccountFormState>(() => accountFormFrom(account));
  const [errors, setErrors] = useState<Partial<Record<AccountField, string>>>({});
  const [unchanged, setUnchanged] = useState(false);
  const set = (k: 'name' | 'initial_balance' | 'annual_rate' | 'cap_amount') => (v: string) => setS((p) => ({ ...p, [k]: v }));
  const create = useSaveMovement(debitApi.createAccount, 'Cuenta creada', onDone);
  const update = useSaveMovement(
    (body: Parameters<typeof debitApi.updateAccount>[1]) => debitApi.updateAccount(account!.id, body),
    'Cuenta actualizada',
    onDone,
  );
  const op = account ? update : create;
  const isInvestment = (account?.type ?? s.type) === 'investment';

  function submit(e: FormEvent) {
    e.preventDefault();
    setUnchanged(false);
    if (account) {
      const r = validateAccountEdit(s, account);
      setErrors(r.ok ? {} : r.errors);
      if (!r.ok) return;
      if (Object.keys(r.value).length === 0) setUnchanged(true);
      else update.save(r.value);
    } else {
      const r = validateAccountCreate(s);
      setErrors(r.ok ? {} : r.errors);
      if (r.ok) create.save(r.value);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <TextField label="Nombre" value={s.name} onChange={set('name')} error={errors.name} maxLength={ACCOUNT_NAME_MAX} placeholder="Ej. Ahorro Banco Norte" />
      {account ? (
        <p className="text-sm text-muted-foreground">
          Tipo: <span className="font-medium text-foreground">{account.type === 'investment' ? 'Ahorro con rendimiento' : 'Efectivo'}</span>
        </p>
      ) : (
        <>
          <Segmented
            legend="Tipo de cuenta"
            name="account-type"
            value={s.type}
            onChange={(type) => setS((p) => ({ ...p, type }))}
            options={[
              { value: 'cash', label: 'Efectivo' },
              { value: 'investment', label: 'Ahorro con rendimiento' },
            ]}
          />
          <MoneyField label="Saldo inicial (opcional)" value={s.initial_balance} onChange={set('initial_balance')} error={errors.initial_balance} hint="Se registra como un depósito de hoy." />
        </>
      )}
      {isInvestment && (
        <fieldset className="grid gap-4 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">Ahorro con rendimiento</legend>
          <div className="grid grid-cols-2 gap-3">
            <RateField value={s.annual_rate} onChange={set('annual_rate')} error={errors.annual_rate} />
            <SelectField
              label="Frecuencia de pago"
              value={s.payment_frequency}
              onChange={(v) => setS((p) => ({ ...p, payment_frequency: v as PaymentFrequency }))}
              options={FREQUENCY_OPTIONS}
              placeholder="Elige"
              error={errors.payment_frequency}
            />
          </div>
          <WeekdaysSwitch checked={s.weekdays_only} onChange={(v) => setS((p) => ({ ...p, weekdays_only: v }))} />
          <MoneyField label="Tope (opcional)" value={s.cap_amount} onChange={set('cap_amount')} error={errors.cap_amount} hint={`Lo que pase del tope va al excedente. ${CAP_NOTE}`} />
        </fieldset>
      )}
      {unchanged && (
        <p role="status" className="text-sm text-muted-foreground">
          No hay cambios que guardar.
        </p>
      )}
      <FormError message={op.serverError} />
      <FormActions busy={op.busy} submitLabel={account ? 'Guardar cambios' : 'Crear cuenta'} onCancel={onCancel} />
    </form>
  );
}

// ── Rendimiento del excedente (sub-config del móvil). Fix H1: la configuración se
// guarda en el sub-apartado y se reutiliza si se vacía y vuelve a crearse. ──
export function SubConfigDialog({
  open,
  onOpenChange,
  subId,
  accountName,
  config,
  fallbackFrequency,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  subId: string;
  accountName: string;
  config: InvestmentConfig | null;
  fallbackFrequency?: PaymentFrequency;
  onSaved?: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rendimiento del excedente</DialogTitle>
          <DialogDescription>
            Tasa del dinero de {accountName} que pasa del tope. Se conserva aunque el excedente se vacíe.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SubConfigForm
            subId={subId}
            initial={{
              annual_rate: config ? String(Number(config.annual_rate)) : '',
              payment_frequency: config?.payment_frequency ?? fallbackFrequency ?? '',
              weekdays_only: config?.weekdays_only ?? false,
            }}
            onCancel={() => onOpenChange(false)}
            onDone={(m) => {
              onOpenChange(false);
              onSaved?.(m);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SubConfigForm({ subId, initial, onCancel, onDone }: { subId: string; initial: SubConfigState; onCancel: () => void; onDone: (m: string) => void }) {
  const [s, setS] = useState<SubConfigState>(initial);
  const [errors, setErrors] = useState<Partial<Record<SubConfigField, string>>>({});
  const save = useSaveMovement(
    (body: Parameters<typeof debitApi.configureInvestment>[1]) => debitApi.configureInvestment(subId, body),
    'Rendimiento del excedente guardado',
    onDone,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateSubConfig(s);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) save.save(r.value);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <RateField value={s.annual_rate} onChange={(v) => setS((p) => ({ ...p, annual_rate: v }))} error={errors.annual_rate} />
        <SelectField
          label="Frecuencia de pago"
          value={s.payment_frequency}
          onChange={(v) => setS((p) => ({ ...p, payment_frequency: v as PaymentFrequency }))}
          options={FREQUENCY_OPTIONS}
          placeholder="Elige"
          error={errors.payment_frequency}
        />
      </div>
      <WeekdaysSwitch checked={s.weekdays_only} onChange={(v) => setS((p) => ({ ...p, weekdays_only: v }))} />
      <FormError message={save.serverError} />
      <FormActions busy={save.busy} submitLabel="Guardar" onCancel={onCancel} />
    </form>
  );
}

// ── Archivar (DELETE): misma validación que el servidor (principal y excedente en 0) ──
export function ArchiveAccountDialog({
  account,
  open,
  onOpenChange,
  onDone,
}: {
  account: Pick<DebitAccountOverview, 'id' | 'name' | 'can_archive' | 'total_balance'>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone?: (message: string) => void;
}) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => debitApi.archiveAccount(account.id),
    onSuccess: async () => {
      await afterOperation(qc);
      onOpenChange(false);
      onDone?.(`${account.name} archivada`);
    },
  });
  const can = account.can_archive;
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
          <AlertDialogTitle>¿Archivar {account.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {can
              ? 'Deja de aparecer en listas, formularios y resúmenes. Sus movimientos se conservan y puedes restaurarla cuando quieras.'
              : 'Solo se puede archivar con saldo en 0 (incluido el excedente). Traspasa o retira el saldo y vuelve a intentarlo.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {m.isError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {errorMessage(m.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{can ? 'Cancelar' : 'Entendido'}</AlertDialogCancel>
          {can && (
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

export function useUnarchiveAccount(onDone?: (message: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { id: string; name: string }) => debitApi.unarchiveAccount(a.id).then(() => a),
    onSuccess: async (a) => {
      await afterOperation(qc);
      onDone?.(`${a.name} restaurada`);
    },
  });
}

// ── Exportar el estado de cuenta: elegir el periodo ──
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => {
  const mm = String(i + 1).padStart(2, '0');
  return { value: mm, label: capitalize(monthName(`2000-${mm}`)) };
});

export function StatementExportDialog({
  open,
  onOpenChange,
  account,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  account: { id: string; name: string };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Exportar estado de cuenta</DialogTitle>
          <DialogDescription>
            {account.name} (principal y excedente): saldo inicial y final, movimientos y cuadre del periodo.
          </DialogDescription>
        </DialogHeader>
        {open && <StatementForm account={account} onCancel={() => onOpenChange(false)} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function StatementForm({ account, onCancel, onDone }: { account: { id: string }; onCancel: () => void; onDone: () => void }) {
  const today = useToday();
  const [preset, setPreset] = useState<StatementPreset>('this_month');
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (q: { from: string; to: string }) => debitApi.exportStatement(account.id, q),
    onSuccess: ({ blob, filename }) => {
      saveBlob(blob, filename);
      onDone();
    },
  });
  const range = statementRange(preset, today, { month, year, from, to });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (m.isPending) return;
    if (!range.ok) {
      setError(range.error);
      return;
    }
    setError(null);
    m.mutate(range.value);
  }

  let detail: ReactNode = null;
  if (preset === 'month') {
    detail = (
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Mes" value={month} onChange={setMonth} options={MONTH_OPTIONS} placeholder="Elige" />
        <SelectField label="Año" value={year} onChange={setYear} options={monthYears(today).map((y) => ({ value: String(y), label: String(y) }))} placeholder="Elige" />
      </div>
    );
  } else if (preset === 'custom') {
    detail = (
      <div className="grid grid-cols-2 gap-3">
        <DateField label="Desde" value={from} onChange={setFrom} />
        <DateField label="Hasta" value={to} onChange={setTo} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Segmented
        legend="Periodo"
        name="statement-period"
        value={preset}
        onChange={(p) => {
          setPreset(p);
          setError(null);
        }}
        options={[
          { value: 'this_month', label: 'Este mes' },
          { value: 'prev_month', label: 'Mes anterior' },
          { value: 'month', label: 'Elegir mes' },
          { value: 'custom', label: 'Personalizado' },
        ]}
      />
      {detail}
      {range.ok && (
        <p className="text-sm text-muted-foreground">
          Del <span className="num text-foreground">{range.value.from.split('-').reverse().join('/')}</span> al{' '}
          <span className="num text-foreground">{range.value.to.split('-').reverse().join('/')}</span>
          {range.value.to === today && ' (saldo final = saldo actual)'}
        </p>
      )}
      <FormError message={error ?? (m.isError ? `No se pudo exportar: ${errorMessage(m.error)}` : null)} />
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button type="button" variant="outline" size="lg" className="h-10" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="submit"
          size="lg"
          className="h-10 min-w-32 aria-disabled:cursor-progress aria-disabled:opacity-70"
          aria-disabled={m.isPending || undefined}
          aria-busy={m.isPending || undefined}
        >
          {m.isPending ? 'Exportando…' : 'Descargar Excel'}
        </Button>
      </div>
    </form>
  );
}
