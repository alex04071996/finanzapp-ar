import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { useFormatters } from '@/lib/format';
import { currentCycleQuery } from '@/lib/queries';
import { paymentSuggestion, validatePayment, type Errors, type PaymentField, type PaymentFormState } from './validation';
import { FormActions, FormError, MoneyField, SelectField, useAccountOptions, useCardOptions } from './fields';
import type { MovementFormProps } from './types';
import { useSaveMovement } from './useSaveMovement';

interface Props extends MovementFormProps {
  defaultCardId?: string; // 3c-2: pago desde la página de la tarjeta
}

// Pago de tarjeta desde débito. Mismas reglas y textos que el modal del móvil:
// monto sugerido = deuda del ciclo anterior (o adelanto al actual), tope = deuda
// total; el backend reparte entre ciclos y descuenta la cuenta con PF1.
export function CardPaymentForm({ defaultCardId, onSuccess, onCancel }: Props) {
  const fmt = useFormatters();
  const cards = useCardOptions();
  const accounts = useAccountOptions();
  const [s, setS] = useState<PaymentFormState>({ card_id: defaultCardId ?? '', amount: '', debit_account_id: '' });
  const [touched, setTouched] = useState(false); // el usuario ya escribió un monto
  const [errors, setErrors] = useState<Errors<PaymentField>>({});
  const cycle = useQuery({ ...currentCycleQuery(s.card_id), enabled: Boolean(s.card_id) });
  const op = useSaveMovement(
    (body: Parameters<typeof creditApi.payment>[1]) => creditApi.payment(s.card_id, body),
    'Pago registrado',
    onSuccess,
  );

  const suggestion = cycle.data ? paymentSuggestion(cycle.data) : null;
  const total = cycle.data ? Number(cycle.data.deuda_total) : null;

  // Al elegir tarjeta (y cargar su ciclo) se propone el monto sugerido, salvo
  // que el usuario ya haya escrito uno.
  const suggestedAmount = suggestion?.amount;
  useEffect(() => {
    if (suggestedAmount !== undefined && !touched) setS((p) => ({ ...p, amount: Number(suggestedAmount) > 0 ? suggestedAmount : '' }));
  }, [suggestedAmount, touched]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validatePayment(s, total, fmt.money);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) op.save(r.value);
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <SelectField
        label="Tarjeta"
        value={s.card_id}
        onChange={(v) => {
          setTouched(false);
          setS((p) => ({ ...p, card_id: v, amount: '' }));
        }}
        options={cards.options}
        loading={cards.loading}
        disabled={Boolean(defaultCardId)}
        placeholder="Elige una tarjeta"
        error={errors.card_id}
      />

      {s.card_id && (
        <div className="rounded-lg border border-border p-3 text-sm" aria-live="polite">
          {cycle.isPending ? (
            <p className="text-muted-foreground">Cargando la deuda de la tarjeta…</p>
          ) : cycle.isError ? (
            <p className="text-destructive">{errorMessage(cycle.error)}</p>
          ) : (
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {Number(cycle.data.deuda_ciclo_anterior) > 0 && (
                <>
                  <dt className="text-muted-foreground">Ciclo anterior</dt>
                  <dd className="num text-right">{fmt.money(cycle.data.deuda_ciclo_anterior)}</dd>
                </>
              )}
              {Number(cycle.data.deuda_ciclo_actual) > 0 && (
                <>
                  <dt className="text-muted-foreground">Ciclo actual</dt>
                  <dd className="num text-right">{fmt.money(cycle.data.deuda_ciclo_actual)}</dd>
                </>
              )}
              <dt className="font-medium">Total</dt>
              <dd className="num text-right font-semibold">{fmt.money(cycle.data.deuda_total)}</dd>
            </dl>
          )}
        </div>
      )}

      {cycle.data && total !== null && total <= 0 ? (
        <p className="text-sm text-muted-foreground">Esta tarjeta no tiene deuda pendiente.</p>
      ) : (
        <>
          <MoneyField
            label={suggestion?.label ?? 'Monto'}
            value={s.amount}
            onChange={(v) => {
              setTouched(true);
              setS((p) => ({ ...p, amount: v }));
            }}
            error={errors.amount}
            hint={
              suggestion
                ? suggestion.hasPrevious
                  ? `Primero se aplica al ciclo anterior (${fmt.money(cycle.data!.deuda_ciclo_anterior)}). El excedente se adelanta al ciclo actual.`
                  : 'Se aplica como adelanto al ciclo actual.'
                : undefined
            }
          />
          <SelectField
            label="Cuenta de débito"
            value={s.debit_account_id}
            onChange={(v) => setS((p) => ({ ...p, debit_account_id: v }))}
            options={accounts.options}
            loading={accounts.loading}
            placeholder="Elige la cuenta que paga"
            error={errors.debit_account_id}
          />
        </>
      )}

      <FormError message={op.serverError} />
      {!(cycle.data && total !== null && total <= 0) && (
        <FormActions busy={op.busy} submitLabel="Registrar pago" onCancel={onCancel} />
      )}
    </form>
  );
}
