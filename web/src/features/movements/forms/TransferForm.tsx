import { useState, type FormEvent } from 'react';
import { debitApi } from '@/lib/api/endpoints';
import { useToday } from '@/lib/dates';
import { validateTransfer, type Errors, type TransferField, type TransferFormState } from './validation';
import { DateField, FormActions, FormError, MoneyField, SelectField, useAccountOptions } from './fields';
import type { MovementFormProps } from './types';
import { useSaveMovement } from './useSaveMovement';

interface Props extends MovementFormProps {
  defaultFromId?: string; // 3c-3: traspaso desde la página de la cuenta
}

export function TransferForm({ defaultFromId, onSuccess, onCancel }: Props) {
  const today = useToday();
  const accounts = useAccountOptions();
  const [s, setS] = useState<TransferFormState>({
    from_account_id: defaultFromId ?? '',
    to_account_id: '',
    amount: '',
    transaction_date: today,
  });
  const [errors, setErrors] = useState<Errors<TransferField>>({});
  const set = (k: TransferField) => (v: string) => setS((p) => ({ ...p, [k]: v }));
  const op = useSaveMovement(debitApi.transfer, 'Traspaso registrado', onSuccess);

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateTransfer(s);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) op.save(r.value);
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <SelectField
        label="Desde"
        value={s.from_account_id}
        onChange={set('from_account_id')}
        options={accounts.options}
        loading={accounts.loading}
        disabled={Boolean(defaultFromId)}
        placeholder="Cuenta de origen"
        error={errors.from_account_id}
        hint="Si el origen tiene excedente (sub-apartado), se descuenta primero de ahí."
      />
      <SelectField
        label="Hacia"
        value={s.to_account_id}
        onChange={set('to_account_id')}
        options={accounts.options.filter((o) => o.value !== s.from_account_id)}
        loading={accounts.loading}
        placeholder="Cuenta de destino"
        error={errors.to_account_id}
      />
      <MoneyField value={s.amount} onChange={set('amount')} error={errors.amount} />
      <DateField value={s.transaction_date} onChange={set('transaction_date')} error={errors.transaction_date} />
      <FormError message={op.serverError} />
      <FormActions busy={op.busy} submitLabel="Registrar traspaso" onCancel={onCancel} />
    </form>
  );
}
