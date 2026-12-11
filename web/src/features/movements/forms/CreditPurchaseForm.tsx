import { useId, useState, type FormEvent } from 'react';
import type { TransactionCategory } from '@finanzapp/contracts';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { creditApi } from '@/lib/api/endpoints';
import { useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { EXPENSE_CATEGORY_OPTIONS, UNCATEGORIZED_LABEL } from '@/lib/labels';
import {
  DESCRIPTION_MAX,
  parseMoney,
  validateCredit,
  validateCreditEdit,
  type CreditField,
  type CreditFormState,
  type Errors,
} from './validation';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useCardOptions, PropertyField, propertyBody, JobField, jobBody } from './fields';
import type { MovementFormProps } from './types';
import { useSaveMovement } from './useSaveMovement';
import { useBudgetNotice } from '@/features/budget/useBudgetNotice';

export interface CreditEdit {
  id: string;
  cardName: string;
  values: Omit<CreditFormState, 'card_id'>;
  property?: { id: string; name: string } | null; // Fase 10a-2 (gasto ligado)
  job?: { id: string; name: string } | null; // Fase 11-1 (costo ligado)
}

interface Props extends MovementFormProps {
  defaultCardId?: string; // 3c-2: formulario dentro de la página de la tarjeta
  edit?: CreditEdit;
}

const NO_CATEGORY = '__none__';
const CATEGORY_OPTIONS = [
  { value: NO_CATEGORY, label: UNCATEGORIZED_LABEL },
  ...EXPENSE_CATEGORY_OPTIONS, // Fase 7a-1: incluye Comisiones e intereses
];

// Cuota mensual de vista previa: monto/N con redondeo HALF_UP a centavos (como el backend).
function installmentPreview(amount: string, months: string): number | null {
  const a = parseMoney(amount);
  const n = Number(months);
  if (a === null || a <= 0 || !Number.isInteger(n) || n < 2) return null;
  return Math.round((a / n) * 100 + Number.EPSILON) / 100;
}

function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3">
      {/* Área táctil ampliada a ≥ 44 px (Fase 3c-4, vista móvil) sin cambiar el aspecto. */}
      <Switch
        id={id}
        checked={props.checked}
        onCheckedChange={props.onChange}
        className="relative after:absolute after:-inset-x-1.5 after:-inset-y-3.5 after:content-['']"
      />
      <Label htmlFor={id} className="cursor-pointer">
        {props.label}
      </Label>
    </div>
  );
}

export function CreditPurchaseForm({ defaultCardId, edit, onSuccess, onCancel }: Props) {
  const today = useToday();
  const fmt = useFormatters();
  const cards = useCardOptions();
  const [s, setS] = useState<CreditFormState>({
    card_id: defaultCardId ?? '',
    amount: '',
    description: '',
    transaction_date: today,
    is_installment: false,
    total_installments: '',
    has_cashback: false,
    cashback_percentage: '',
    category: '',
    ...edit?.values,
  });
  const [errors, setErrors] = useState<Errors<CreditField>>({});
  const [propertyId, setPropertyId] = useState(edit?.property?.id ?? ''); // Fase 10a-2
  const [jobId, setJobId] = useState(edit?.job?.id ?? ''); // Fase 11-1
  const prop = { ...propertyBody(propertyId, edit ? (edit.property?.id ?? null) : undefined), ...jobBody(jobId, edit ? (edit.job?.id ?? null) : undefined) };
  const set = <K extends CreditField>(k: K) => (v: CreditFormState[K]) => setS((p) => ({ ...p, [k]: v }));

  // Fase 8a-2: aviso de presupuesto al registrar (no bloquea).
  const budget = useBudgetNotice(!edit);
  const create = useSaveMovement(creditApi.createTransaction, 'Compra registrada', (m) => onSuccess?.(budget.withNotice(m)));
  const update = useSaveMovement(
    (body: Parameters<typeof creditApi.updateTransaction>[1]) => creditApi.updateTransaction(edit!.id, body),
    'Compra actualizada',
    onSuccess,
  );
  const op = edit ? update : create;
  const cuota = s.is_installment ? installmentPreview(s.amount, s.total_installments) : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (edit) {
      const r = validateCreditEdit(s);
      setErrors(r.ok ? {} : r.errors);
      if (r.ok) update.save({ ...r.value, ...prop });
    } else {
      const r = validateCredit(s);
      setErrors(r.ok ? {} : r.errors);
      if (r.ok) {
        budget.prepare({ category: r.value.category ?? null, amount: r.value.amount, date: r.value.transaction_date });
        create.save({ ...r.value, ...prop });
      }
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {edit ? (
        <p className="text-sm text-muted-foreground">
          Tarjeta: <span className="font-medium text-foreground">{edit.cardName}</span>
        </p>
      ) : (
        <SelectField
          label="Tarjeta"
          value={s.card_id}
          onChange={set('card_id')}
          options={cards.options}
          loading={cards.loading}
          disabled={Boolean(defaultCardId)}
          placeholder="Elige una tarjeta"
          error={errors.card_id}
        />
      )}
      <MoneyField label="Monto total" value={s.amount} onChange={set('amount')} error={errors.amount} />
      <TextField
        label="Descripción"
        value={s.description}
        onChange={set('description')}
        error={errors.description}
        maxLength={DESCRIPTION_MAX}
        placeholder="Ej. Restaurante"
      />
      <DateField label="Fecha de compra" value={s.transaction_date} onChange={set('transaction_date')} error={errors.transaction_date} />
      <SelectField
        label="Categoría (opcional)"
        value={s.category || NO_CATEGORY}
        onChange={(v) => set('category')(v === NO_CATEGORY ? '' : (v as TransactionCategory))}
        options={CATEGORY_OPTIONS}
        placeholder="Sin categoría"
      />
      <PropertyField value={propertyId} onChange={setPropertyId} current={edit?.property} />
      <JobField value={jobId} onChange={setJobId} current={edit?.job} />

      <fieldset className="grid gap-3 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-medium">Opciones</legend>
        <Toggle label="Compra a meses" checked={s.is_installment} onChange={set('is_installment')} />
        {s.is_installment && (
          <Field
            label="Número de meses"
            error={errors.total_installments}
            hint={cuota !== null ? `Cuota mensual: ${fmt.money(cuota)} durante ${s.total_installments} meses` : undefined}
          >
            {(a) => (
              <Input
                {...a}
                className="num h-10 w-full"
                inputMode="numeric"
                placeholder="Ej. 6"
                value={s.total_installments}
                onChange={(e) => set('total_installments')(e.target.value)}
              />
            )}
          </Field>
        )}
        <Toggle label="Tiene cashback" checked={s.has_cashback} onChange={set('has_cashback')} />
        {s.has_cashback && (
          <Field label="Porcentaje de cashback" error={errors.cashback_percentage}>
            {(a) => (
              <Input
                {...a}
                className="num h-10 w-full"
                inputMode="decimal"
                placeholder="Ej. 1.5"
                value={s.cashback_percentage}
                onChange={(e) => set('cashback_percentage')(e.target.value)}
              />
            )}
          </Field>
        )}
        {edit && s.is_installment && (
          <p className="text-[0.8125rem] text-muted-foreground">
            Al guardar, las cuotas se recalculan y se reinician (el ciclo sigue abierto).
          </p>
        )}
      </fieldset>

      <FormError message={op.serverError} />
      <FormActions busy={op.busy} submitLabel={edit ? 'Guardar cambios' : 'Registrar compra'} onCancel={onCancel} />
    </form>
  );
}
