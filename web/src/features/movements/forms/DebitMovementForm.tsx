import { useState, type FormEvent } from 'react';
import type { IncomeCategory, MovementCategory, TransactionCategory } from '@finanzapp/contracts';
import { EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS, UNCATEGORIZED_LABEL } from '@/lib/labels';
import { debitApi } from '@/lib/api/endpoints';
import { useToday } from '@/lib/dates';
import { DESCRIPTION_MAX, validateDebit, validateDebitEdit, type DebitField, type DebitFormState, type Errors } from './validation';
import { DateField, FormActions, FormError, JobField, jobBody, MoneyField, PropertyField, propertyBody, SelectField, TextField, useAccountOptions } from './fields';
import type { MovementFormProps } from './types';
import { useSaveMovement } from './useSaveMovement';
import { useBudgetNotice } from '@/features/budget/useBudgetNotice';

// Edición de un movimiento existente (la cuenta y el tipo no cambian).
export interface DebitEdit {
  id: string;
  accountName: string;
  amount: string;
  description: string;
  date: string;
  parts: number; // partes de la operación (0 si es una sola fila)
  category: MovementCategory | null; // Fase 7a-1
  property?: { id: string; name: string } | null; // Fase 10a-2 (gasto ligado)
  job?: { id: string; name: string } | null; // Fase 11-1 (costo ligado)
}

interface Props extends MovementFormProps {
  defaultAccountId?: string; // 3c-3: formulario dentro de la página de la cuenta
  edit?: DebitEdit;
}

// Fase 7a-1: gasto → categorías de gasto; depósito → de ingreso.
const NO_CATEGORY = '__none__';
const CATEGORY_OPTIONS = {
  expense: [{ value: NO_CATEGORY, label: UNCATEGORIZED_LABEL }, ...EXPENSE_CATEGORY_OPTIONS],
  deposit: [{ value: NO_CATEGORY, label: UNCATEGORIZED_LABEL }, ...INCOME_CATEGORY_OPTIONS],
} as const;

const COPY = {
  expense: { verb: 'Registrar gasto', ok: 'Gasto registrado', placeholder: 'Ej. Supermercado' },
  deposit: { verb: 'Registrar depósito', ok: 'Depósito registrado', placeholder: 'Ej. Nómina' },
} as const;

// Núcleo compartido de gasto y depósito de débito.
function DebitMovementForm({ type, defaultAccountId, edit, onSuccess, onCancel }: Props & { type: 'expense' | 'deposit' }) {
  const today = useToday();
  const accounts = useAccountOptions();
  const [s, setS] = useState<DebitFormState>({
    account_id: defaultAccountId ?? '',
    amount: edit?.amount ?? '',
    description: edit?.description ?? '',
    transaction_date: edit?.date ?? today,
    category: (edit?.category as TransactionCategory | IncomeCategory | null) ?? '',
  });
  const [errors, setErrors] = useState<Errors<DebitField>>({});
  const [propertyId, setPropertyId] = useState(edit?.property?.id ?? ''); // Fase 10a-2 (solo gastos)
  const set = (k: DebitField) => (v: string) => setS((p) => ({ ...p, [k]: v }));
  const [jobId, setJobId] = useState(edit?.job?.id ?? ''); // Fase 11-1 (solo gastos)
  const prop = type === 'expense' ? { ...propertyBody(propertyId, edit ? (edit.property?.id ?? null) : undefined), ...jobBody(jobId, edit ? (edit.job?.id ?? null) : undefined) } : {};

  // Fase 8a-2: aviso de presupuesto al registrar un gasto (no bloquea).
  const budget = useBudgetNotice(!edit && type === 'expense');
  const create = useSaveMovement(debitApi.createTransaction, COPY[type].ok, (m) => onSuccess?.(budget.withNotice(m)));
  const update = useSaveMovement(
    (body: Parameters<typeof debitApi.updateTransaction>[1]) => debitApi.updateTransaction(edit!.id, body),
    'Movimiento actualizado',
    onSuccess,
  );
  const op = edit ? update : create;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (edit) {
      const r = validateDebitEdit(s);
      setErrors(r.ok ? {} : r.errors);
      if (r.ok) update.save({ ...r.value, ...prop });
    } else {
      const r = validateDebit(s, type);
      setErrors(r.ok ? {} : r.errors);
      if (r.ok) {
        if (type === 'expense') budget.prepare({ category: r.value.category ?? null, amount: r.value.amount, date: r.value.transaction_date });
        create.save({ ...r.value, ...prop });
      }
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {edit ? (
        <p className="text-sm text-muted-foreground">
          Cuenta: <span className="font-medium text-foreground">{edit.accountName}</span>
        </p>
      ) : (
        <SelectField
          label="Cuenta"
          value={s.account_id}
          onChange={set('account_id')}
          options={accounts.options}
          loading={accounts.loading}
          disabled={Boolean(defaultAccountId)}
          placeholder="Elige una cuenta"
          error={errors.account_id}
          hint={
            type === 'expense'
              ? 'Si la cuenta tiene excedente (sub-apartado), se descuenta primero de ahí.'
              : 'Si el depósito supera el tope de la cuenta, el excedente va a su sub-apartado.'
          }
        />
      )}
      <MoneyField
        value={s.amount}
        onChange={set('amount')}
        error={errors.amount}
        autoFocus={Boolean(edit)}
        hint={
          edit && edit.parts > 1
            ? `Esta operación tiene ${edit.parts} partes; un monto nuevo se vuelve a repartir con las mismas reglas.`
            : undefined
        }
      />
      <TextField
        label="Descripción"
        value={s.description}
        onChange={set('description')}
        error={errors.description}
        maxLength={DESCRIPTION_MAX}
        placeholder={COPY[type].placeholder}
      />
      <SelectField
        label="Categoría (opcional)"
        value={s.category || NO_CATEGORY}
        onChange={(v) => set('category')(v === NO_CATEGORY ? '' : v)}
        options={[...CATEGORY_OPTIONS[type]]}
        placeholder={UNCATEGORIZED_LABEL}
      />
      {type === 'expense' && <PropertyField value={propertyId} onChange={setPropertyId} current={edit?.property} />}
      {type === 'expense' && <JobField value={jobId} onChange={setJobId} current={edit?.job} />}
      <DateField value={s.transaction_date} onChange={set('transaction_date')} error={errors.transaction_date} />
      <FormError message={op.serverError} />
      <FormActions busy={op.busy} submitLabel={edit ? 'Guardar cambios' : COPY[type].verb} onCancel={onCancel} />
    </form>
  );
}

export function DebitExpenseForm(props: Props) {
  return <DebitMovementForm type="expense" {...props} />;
}

export function DebitDepositForm(props: Props) {
  return <DebitMovementForm type="deposit" {...props} />;
}
