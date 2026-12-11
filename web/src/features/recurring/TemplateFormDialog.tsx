import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RecurringEndType, RecurringFrequency, RecurringKind, RecurringTemplate } from '@finanzapp/contracts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { recurringApi } from '@/lib/api/endpoints';
import { plansQuery } from '@/lib/queries';
import { dmy, useToday } from '@/lib/dates';
import { EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS, UNCATEGORIZED_LABEL } from '@/lib/labels';
import { Segmented } from '@/features/debit/AccountDialogs';
import {
  DateField,
  FormActions,
  FormError,
  MoneyField,
  SelectField,
  TextField,
  useAccountOptions,
  useCardOptions,
} from '@/features/movements/forms/fields';
import { useSaveMovement } from '@/features/movements/forms/useSaveMovement';
import {
  END_LABELS,
  FREQUENCY_LABELS,
  KIND_LABELS,
  emptyTemplateForm,
  formFromTemplate,
  validateTemplate,
  type TemplateErrors,
  type TemplateField,
  type TemplateFormState,
} from './labels';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — crear / editar una plantilla. Las próximas fechas las calcula el
// servidor (POST /api/recurring/preview): las reglas viven en un solo lugar.
// Editar no cambia el tipo y solo afecta lo futuro.
// ─────────────────────────────────────────────────────────────────────────

const NONE = '__none__';

export function TemplateFormDialog({
  open,
  onOpenChange,
  template,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  template?: RecurringTemplate;
  /** Fase 8b-1: valores iniciales (p. ej. "Programar aportación" desde una meta). */
  initial?: Partial<TemplateFormState>;
  onSaved: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{template ? `Editar: ${template.description}` : 'Nueva plantilla recurrente'}</DialogTitle>
          <DialogDescription>
            {template
              ? 'Los cambios aplican a las próximas fechas; lo ya registrado no cambia.'
              : 'Renta, servicios, suscripciones, nómina… Monto fijo o variable (se captura al confirmar).'}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <TemplateForm
            template={template}
            initial={initial}
            onCancel={() => onOpenChange(false)}
            onDone={(m) => {
              onOpenChange(false);
              onSaved(m);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function usePreview(s: TemplateFormState) {
  // Espera 300 ms tras el último cambio para no pedir una vista previa por tecla.
  const key = JSON.stringify([s.frequency, s.interval_months, s.start_date, s.end_type, s.end_date, s.max_occurrences]);
  const [debounced, setDebounced] = useState(key);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(key), 300);
    return () => clearTimeout(id);
  }, [key]);
  const valid = validateTemplate({ ...s, account_id: 'x', to_account_id: 'y', card_id: 'z', description: 'x', variable: true });
  return useQuery({
    queryKey: ['recurring', 'preview', debounced],
    enabled: valid.ok,
    retry: false,
    queryFn: () => {
      const v = valid.ok ? valid.value : null;
      return recurringApi.preview({
        frequency: v!.frequency,
        interval_months: v!.interval_months,
        start_date: v!.start_date,
        end_type: v!.end_type,
        end_date: v!.end_date,
        max_occurrences: v!.max_occurrences,
        count: 5,
      });
    },
  });
}

function TemplateForm({
  template,
  initial,
  onCancel,
  onDone,
}: {
  template?: RecurringTemplate;
  initial?: Partial<TemplateFormState>;
  onCancel: () => void;
  onDone: (m: string) => void;
}) {
  const today = useToday();
  const [s, setS] = useState<TemplateFormState>(() => (template ? formFromTemplate(template) : { ...emptyTemplateForm(today), ...initial }));
  // Fase 8b-1: metas activas para "Aportación a meta".
  const plansQ = useQuery({ ...plansQuery(), enabled: s.kind === 'plan_contribution' });
  const planOptions = (plansQ.data?.items ?? []).filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  const [errors, setErrors] = useState<TemplateErrors>({});
  const set = <K extends TemplateField>(k: K) => (v: TemplateFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  const accounts = useAccountOptions();
  const cards = useCardOptions();
  const preview = usePreview(s);

  const create = useSaveMovement(recurringApi.create, 'Plantilla creada', onDone);
  const update = useSaveMovement(
    (body: Parameters<typeof recurringApi.update>[1]) => recurringApi.update(template!.id, body),
    'Plantilla actualizada',
    onDone,
  );
  const op = template ? update : create;

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateTemplate(s);
    setErrors(r.ok ? {} : r.errors);
    if (!r.ok) return;
    if (template) {
      const { kind: _k, ...rest } = r.value;
      update.save(rest);
    } else create.save(r.value);
  }

  const categoryOptions =
    s.kind === 'debit_deposit' ? INCOME_CATEGORY_OPTIONS : s.kind === 'transfer' || s.kind === 'plan_contribution' ? null : EXPENSE_CATEGORY_OPTIONS;

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {template ? (
        <p className="text-sm text-muted-foreground">
          Tipo: <span className="font-medium text-foreground">{KIND_LABELS[s.kind]}</span>
        </p>
      ) : (
        <Segmented<RecurringKind>
          legend="Tipo"
          name="rec-kind"
          value={s.kind}
          onChange={(k) => setS((p) => ({ ...p, kind: k, category: '' }))}
          options={(Object.keys(KIND_LABELS) as RecurringKind[]).filter((k) => k !== 'loan_payment').map((k) => ({ value: k, label: KIND_LABELS[k] }))} // Fase 9-1: el pago de préstamo se crea desde Préstamos
        />
      )}

      {s.kind === 'plan_contribution' ? (
        <div className="grid gap-1">
          <SelectField label="Meta" value={s.plan_id} onChange={set('plan_id')} options={planOptions} loading={plansQ.isPending} placeholder="Elige una meta" error={errors.plan_id} />
          <p className="text-[0.8125rem] text-muted-foreground">Aportación virtual: no mueve dinero entre cuentas, no cuenta como gasto ni en el presupuesto.</p>
        </div>
      ) : s.kind === 'credit_purchase' ? (
        <SelectField label="Tarjeta" value={s.card_id} onChange={set('card_id')} options={cards.options} loading={cards.loading} placeholder="Elige una tarjeta" error={errors.card_id} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={s.kind === 'transfer' ? 'Cuenta origen' : 'Cuenta'}
            value={s.account_id}
            onChange={set('account_id')}
            options={accounts.options}
            loading={accounts.loading}
            placeholder="Elige una cuenta"
            error={errors.account_id}
          />
          {s.kind === 'transfer' && (
            <SelectField
              label="Cuenta destino"
              value={s.to_account_id}
              onChange={set('to_account_id')}
              options={accounts.options.filter((o) => o.value !== s.account_id)}
              loading={accounts.loading}
              placeholder="Elige una cuenta"
              error={errors.to_account_id}
            />
          )}
        </div>
      )}

      <TextField label="Descripción" value={s.description} onChange={set('description')} error={errors.description} maxLength={255} placeholder="Ej. Renta, Internet, Luz" />

      <div className="grid gap-3 rounded-lg border border-border p-3">
        <div className="flex min-h-10 items-center justify-between gap-3">
          <Label htmlFor="rec-variable" className="cursor-pointer">
            Monto variable
            <span className="block text-[0.8125rem] font-normal text-muted-foreground">Luz, agua, gas: se captura al confirmar</span>
          </Label>
          <Switch id="rec-variable" checked={s.variable} onCheckedChange={(v) => setS((p) => ({ ...p, variable: v, mode: v ? 'confirm' : p.mode }))} />
        </div>
        {!s.variable && <MoneyField value={s.amount} onChange={set('amount')} error={errors.amount} />}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {categoryOptions && (
          <SelectField
            label="Categoría (opcional)"
            value={s.category || NONE}
            onChange={(v) => set('category')(v === NONE ? '' : v)}
            options={[{ value: NONE, label: UNCATEGORIZED_LABEL }, ...categoryOptions]}
            placeholder={UNCATEGORIZED_LABEL}
          />
        )}
        {s.kind === 'credit_purchase' && (
          <TextField label="Cashback % (opcional)" value={s.cashback} onChange={set('cashback')} error={errors.cashback} placeholder="Ej. 5" />
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Frecuencia"
          value={s.frequency}
          onChange={(v) => set('frequency')(v as RecurringFrequency)}
          options={(Object.keys(FREQUENCY_LABELS) as RecurringFrequency[]).map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }))}
          placeholder="Frecuencia"
        />
        {s.frequency === 'every_n_months' && (
          <TextField label="Cada cuántos meses" value={s.interval_months} onChange={set('interval_months')} error={errors.interval_months} placeholder="Ej. 3" />
        )}
        <DateField label="Inicio" value={s.start_date} onChange={set('start_date')} error={errors.start_date} />
      </div>
      <p className="-mt-2 text-[0.8125rem] text-muted-foreground">
        El día del inicio define el día del mes; si un mes no lo tiene, cae en su último día. No se crean fechas anteriores a hoy.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Fin"
          value={s.end_type}
          onChange={(v) => set('end_type')(v as RecurringEndType)}
          options={(Object.keys(END_LABELS) as RecurringEndType[]).map((k) => ({ value: k, label: END_LABELS[k] }))}
          placeholder="Fin"
        />
        {s.end_type === 'date' && <DateField label="Fecha de fin" value={s.end_date} onChange={set('end_date')} error={errors.end_date} />}
        {s.end_type === 'count' && (
          <TextField label="Número de veces (desde el inicio)" value={s.max_occurrences} onChange={set('max_occurrences')} error={errors.max_occurrences} />
        )}
      </div>

      <Segmented<'confirm' | 'auto'>
        legend="Al llegar la fecha"
        name="rec-mode"
        value={s.variable ? 'confirm' : s.mode}
        onChange={(m) => {
          if (!s.variable) set('mode')(m);
        }}
        options={[
          { value: 'confirm', label: 'Pedir confirmación' },
          { value: 'auto', label: s.variable ? 'Automático (solo monto fijo)' : 'Registrar automáticamente' },
        ]}
      />

      <section aria-label="Próximas fechas" className="rounded-lg bg-muted px-3 py-2 text-sm">
        <p className="font-medium text-foreground">Próximas fechas</p>
        <p className="num text-muted-foreground" aria-live="polite">
          {preview.isFetching && !preview.data
            ? 'Calculando…'
            : preview.data
              ? preview.data.dates.length
                ? preview.data.dates.map(dmy).join(' · ')
                : 'Ninguna (la regla ya terminó)'
              : 'Completa la frecuencia y las fechas.'}
        </p>
      </section>

      <FormError message={op.serverError} />
      <FormActions busy={op.busy} submitLabel={template ? 'Guardar cambios' : 'Crear plantilla'} onCancel={onCancel} />
    </form>
  );
}
