import { useState, type ReactNode } from 'react';
import { BudgetWarning, splitNotice } from '@/features/budget/BudgetWarning';
import { CheckCircle2, Plus } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  CardPaymentForm,
  CreditPurchaseForm,
  DebitDepositForm,
  DebitExpenseForm,
  TransferForm,
  type MovementFormProps,
} from '@/features/movements/forms';

// "Registrar movimiento" (Fase 3c-1): un solo diálogo con selector de tipo que
// monta el formulario correspondiente. Los formularios son independientes y se
// reutilizan en las páginas de Crédito y Débito (3c-2/3c-3).
const TYPES = [
  { id: 'purchase', label: 'Compra con tarjeta', Form: CreditPurchaseForm },
  { id: 'expense', label: 'Gasto de débito', Form: DebitExpenseForm },
  { id: 'deposit', label: 'Depósito', Form: DebitDepositForm },
  { id: 'transfer', label: 'Traspaso', Form: TransferForm },
  { id: 'payment', label: 'Pago de tarjeta', Form: CardPaymentForm },
] as const satisfies readonly { id: string; label: string; Form: (p: MovementFormProps) => ReactNode }[];
type TypeId = (typeof TYPES)[number]['id'];

export function RecordMovementButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<TypeId>('purchase');
  const [done, setDone] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0); // remonta el formulario ("Registrar otro")
  const current = TYPES.find((t) => t.id === type)!;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setDone(null);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          size="lg"
          className="h-11 rounded-control px-4.5 font-semibold"
          aria-label={compact ? 'Registrar movimiento' : undefined}
        >
          <Plus className="size-4.5" aria-hidden="true" />
          {!compact && 'Registrar movimiento'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Registrar movimiento</DialogTitle>
          <DialogDescription>Elige qué quieres registrar.</DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="grid justify-items-center gap-4 py-4 text-center" role="status">
            <CheckCircle2 className="size-10 text-positive" aria-hidden="true" />
            <p className="text-base font-medium">{splitNotice(done)[0]}</p>
            <BudgetWarning text={splitNotice(done)[1]} />
            <div className="flex gap-2">
              <Button variant="outline" size="lg" className="h-10" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
              <Button
                size="lg"
                className="h-10"
                autoFocus
                onClick={() => {
                  setDone(null);
                  setFormKey((k) => k + 1);
                }}
              >
                Registrar otro
              </Button>
            </div>
          </div>
        ) : (
          <>
            <fieldset>
              <legend className="sr-only">Tipo de movimiento</legend>
              <div className="flex flex-wrap gap-1.5">
                {TYPES.map((t) => (
                  <label
                    key={t.id}
                    className={cn(
                      'inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium transition-colors',
                      'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                      type === t.id
                        ? 'border-transparent bg-primary text-primary-foreground'
                        : 'border-control text-foreground hover:bg-muted',
                    )}
                  >
                    <input
                      type="radio"
                      name="movement-type"
                      value={t.id}
                      checked={type === t.id}
                      onChange={() => setType(t.id)}
                      className="sr-only"
                    />
                    {t.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <current.Form key={`${type}-${formKey}`} onSuccess={setDone} onCancel={() => onOpenChange(false)} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
