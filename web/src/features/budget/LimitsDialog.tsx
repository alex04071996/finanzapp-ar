import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { BudgetKey, BudgetMonthResponse } from '@finanzapp/contracts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { budgetApi } from '@/lib/api/endpoints';
import { afterOperation } from '@/lib/queries';
import { errorMessage } from '@/lib/api/errors';
import { capitalize, monthName, useFormatters } from '@/lib/format';
import { EXPENSE_CATEGORY_OPTIONS } from '@/lib/labels';
import { FormActions, FormError, MoneyField } from '@/features/movements/forms/fields';
import { budgetKeyLabel } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — configurar límites. Dos modos:
//  - 'base': límite que se repite cada mes; rige desde el mes en curso (los
//    meses pasados conservan el suyo). Vacío = sin límite.
//  - 'month': ajuste SOLO de ese mes (en curso o futuro). Vacío = usa el base.
// Solo se envían las categorías que cambiaron.
// ─────────────────────────────────────────────────────────────────────────

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
export const BUDGET_FORM_KEYS: BudgetKey[] = ['GLOBAL', ...EXPENSE_CATEGORY_OPTIONS.map((o) => o.value)];
const monthText = (m: string) => `${capitalize(monthName(m))} ${m.slice(0, 4)}`;

/** Valores iniciales del formulario a partir del avance del mes. */
export function initialValues(b: BudgetMonthResponse, mode: 'base' | 'month'): Record<string, { value: string; base: string | null }> {
  const lines = new Map([b.global, ...b.categories].map((l) => [l.key, l]));
  const out: Record<string, { value: string; base: string | null }> = {};
  for (const key of BUDGET_FORM_KEYS) {
    const l = lines.get(key);
    const base = l?.base_limit ?? null;
    const value = mode === 'base' ? (base ?? '') : l?.limit_source === 'month' ? (l.limit ?? '') : '';
    out[key] = { value: value ? String(Number(value)) : '', base };
  }
  return out;
}

export function LimitsDialog({
  open,
  onOpenChange,
  mode,
  budget,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: 'base' | 'month';
  budget: BudgetMonthResponse | undefined;
  onSaved: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{mode === 'base' ? 'Configurar límites' : `Ajustar ${budget ? monthText(budget.month) : 'el mes'}`}</DialogTitle>
          <DialogDescription>
            {mode === 'base'
              ? `Se repiten cada mes y rigen desde ${budget ? monthText(budget.current_month) : 'el mes en curso'}; los meses pasados conservan su límite. Vacío = sin límite. "Sin categoría" no tiene límite propio pero cuenta para el global.`
              : 'Solo para este mes; lo no gastado no se acumula. Vacío = usa el límite base.'}
          </DialogDescription>
        </DialogHeader>
        {open && budget && (
          <LimitsForm
            mode={mode}
            budget={budget}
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

function LimitsForm({ mode, budget, onCancel, onDone }: { mode: 'base' | 'month'; budget: BudgetMonthResponse; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const [initial] = useState(() => initialValues(budget, mode));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v.value])));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: (items: { key: BudgetKey; amount: number | null }[]) =>
      mode === 'base' ? budgetApi.updateLimits({ limits: items }) : budgetApi.updateMonth(budget.month, { overrides: items }),
    onSuccess: async () => {
      await afterOperation(qc); // Fase 8b-1: refresco centralizado
      onDone(mode === 'base' ? 'Límites guardados' : `Ajuste de ${monthText(budget.month)} guardado`);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const items: { key: BudgetKey; amount: number | null }[] = [];
    for (const key of BUDGET_FORM_KEYS) {
      const raw = (values[key] ?? '').replace(/,/g, '').trim();
      if (raw && (!MONEY.test(raw) || Number(raw) <= 0)) {
        errs[key] = 'Monto mayor a 0 con máximo 2 decimales';
        continue;
      }
      const before = initial[key]!.value;
      if (raw === before || (raw && before && Number(raw) === Number(before))) continue;
      items.push({ key, amount: raw ? Number(raw) : null });
    }
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    if (!items.length) return onDone('Sin cambios');
    save.mutate(items);
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {BUDGET_FORM_KEYS.map((key) => {
          const base = initial[key]!.base;
          return (
            <MoneyField
              key={key}
              label={key === 'GLOBAL' ? 'Global (todo el gasto)' : budgetKeyLabel(key)}
              value={values[key] ?? ''}
              onChange={(v) => setValues((p) => ({ ...p, [key]: v }))}
              error={errors[key]}
              hint={mode === 'month' ? (base ? `Base: ${fmt.money(base)}` : 'Sin límite base') : undefined}
            />
          );
        })}
      </div>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={mode === 'base' ? 'Guardar límites' : 'Guardar ajuste'} onCancel={onCancel} />
    </form>
  );
}
