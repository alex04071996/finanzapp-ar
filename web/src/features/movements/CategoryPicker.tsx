import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { IncomeCategory, MovementDto, TransactionCategory } from '@finanzapp/contracts';
import { movementsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS, UNCATEGORIZED_LABEL } from '@/lib/labels';
import { afterOperation } from '@/lib/queries';
import { SelectField } from './forms/fields';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-1 — cambiar SOLO la categoría desde el detalle, aunque el movimiento
// esté bloqueado (periodo o ciclo cerrado, cuenta archivada): no mueve saldos.
// Se guarda al elegir (PATCH /api/movements/:source/:id/category); con
// operation_id el servidor la aplica a todas sus partes.
// ─────────────────────────────────────────────────────────────────────────

const NONE = '__none__';

export function categoryOptionsFor(kind: MovementDto['kind']) {
  const list = kind === 'income' ? INCOME_CATEGORY_OPTIONS : EXPENSE_CATEGORY_OPTIONS;
  return [{ value: NONE, label: UNCATEGORIZED_LABEL }, ...list];
}

export function CategoryPicker({ m }: { m: MovementDto }) {
  const qc = useQueryClient();
  const [value, setValue] = useState<string>(m.category ?? NONE);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (v: string) =>
      movementsApi.setCategory(m.source, m.id, {
        category: v === NONE ? null : (v as TransactionCategory | IncomeCategory),
      }),
    onSuccess: async () => {
      setSaved(true);
      await afterOperation(qc);
    },
  });

  function change(v: string) {
    if (save.isPending || v === value) return; // guarda (no `disabled`: conserva el foco)
    const prev = value;
    setValue(v);
    setSaved(false);
    save.mutate(v, { onError: () => setValue(prev) });
  }

  const hint = save.isPending
    ? 'Guardando…'
    : saved
      ? 'Categoría guardada.'
      : m.editable
        ? 'Se guarda al elegirla.'
        : 'Se guarda al elegirla. Puedes cambiarla aunque el movimiento esté bloqueado: no mueve saldos.';

  return (
    <div className="grid gap-1.5">
      <SelectField
        label="Categoría"
        value={value}
        onChange={change}
        options={categoryOptionsFor(m.kind)}
        placeholder={UNCATEGORIZED_LABEL}
        error={save.isError ? errorMessage(save.error) : undefined}
        hint={<span aria-live="polite">{hint}</span>}
      />
    </div>
  );
}
