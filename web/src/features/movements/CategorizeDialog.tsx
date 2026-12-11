import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CategorizeMovementsRequest,
  CategorizeMovementsResponse,
  IncomeCategory,
  MovementRef,
  MovementsFilter,
  TransactionCategory,
} from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { movementsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { categoryLabel, EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS } from '@/lib/labels';
import { afterOperation } from '@/lib/queries';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-1 — "Asignar categoría" a varios movimientos de golpe: a los
// SELECCIONADOS (lista) o a TODO LO FILTRADO (el servidor resuelve el filtro, más
// allá de lo cargado). Antes de confirmar se pide un conteo sin escribir
// (dry_run): cuántos se clasifican y cuántos no aplican (otro tipo; traspasos,
// pagos, rendimientos o ajustes). Una sola transacción en el servidor.
// ─────────────────────────────────────────────────────────────────────────

export type CategorizeScope = 'selected' | 'filtered';
type Category = TransactionCategory | IncomeCategory;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('es-MX')} ${n === 1 ? one : many}`;

// Texto del conteo (también lo usa la prueba).
export function previewText(r: CategorizeMovementsResponse, category: string): string {
  const head = r.updated
    ? `Se asignará «${categoryLabel(category)}» a ${plural(r.updated, 'movimiento', 'movimientos')}.`
    : 'Ningún movimiento recibe esta categoría.';
  const notes: string[] = [];
  if (r.skipped_by_reason.wrong_kind) {
    notes.push(`${plural(r.skipped_by_reason.wrong_kind, 'es', 'son')} de otro tipo (gasto ↔ depósito)`);
  }
  if (r.skipped_by_reason.not_categorizable) {
    notes.push(`${plural(r.skipped_by_reason.not_categorizable, 'no lleva', 'no llevan')} categoría (traspasos, pagos, rendimientos o ajustes)`);
  }
  if (r.skipped_by_reason.not_found) notes.push(`${plural(r.skipped_by_reason.not_found, 'ya no existe', 'ya no existen')}`);
  return notes.length ? `${head} Se omiten: ${notes.join('; ')}.` : head;
}

export function CategorizeDialog({
  open,
  onOpenChange,
  selected,
  filter,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selected: MovementRef[];
  filter: MovementsFilter;
  onDone: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Asignar categoría</DialogTitle>
          <DialogDescription>
            Cambia solo la categoría (también en periodos o ciclos cerrados): no mueve saldos.
          </DialogDescription>
        </DialogHeader>
        {open && <CategorizeForm selected={selected} filter={filter} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function CategorizeForm({
  selected,
  filter,
  onCancel,
  onDone,
}: {
  selected: MovementRef[];
  filter: MovementsFilter;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const id = useId();
  const qc = useQueryClient();
  const [scope, setScope] = useState<CategorizeScope>(selected.length ? 'selected' : 'filtered');
  const [category, setCategory] = useState<Category | ''>('');

  const { sort: _sort, ...feedFilter } = filter;
  const body = (dry: boolean): CategorizeMovementsRequest | null =>
    category
      ? { category, ...(scope === 'selected' ? { items: selected } : { filter: feedFilter }), dry_run: dry }
      : null;

  // Conteo sin escribir (se repite al cambiar la categoría o el alcance).
  const preview = useQuery({
    queryKey: ['movements', 'categorize-preview', scope, category, scope === 'selected' ? selected : feedFilter],
    queryFn: () => movementsApi.categorize(body(true)!),
    enabled: Boolean(category),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const apply = useMutation({
    mutationFn: () => movementsApi.categorize(body(false)!),
    onSuccess: async (r) => {
      await afterOperation(qc);
      onDone(`Categoría «${categoryLabel(category)}» asignada a ${plural(r.updated, 'movimiento', 'movimientos')}.`);
    },
  });

  const canApply = Boolean(category) && preview.isSuccess && preview.data.updated > 0;

  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Aplicar a</legend>
        {(
          [
            ['selected', `Los seleccionados (${selected.length.toLocaleString('es-MX')})`],
            ['filtered', 'Todo lo filtrado (incluye lo que aún no se carga)'],
          ] as const
        ).map(([v, label]) => (
          <label
            key={v}
            className={`flex min-h-10 items-center gap-2.5 rounded-md border border-control px-3 text-sm ${v === 'selected' && !selected.length ? 'opacity-60' : 'cursor-pointer'}`}
          >
            <input
              type="radio"
              name={`${id}-scope`}
              value={v}
              checked={scope === v}
              disabled={v === 'selected' && !selected.length}
              onChange={() => setScope(v)}
              className="size-4 accent-primary"
            />
            {label}
          </label>
        ))}
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-cat`}>Categoría</Label>
        <Select value={category} onValueChange={(v) => setCategory(v as Category)}>
          <SelectTrigger id={`${id}-cat`} className="h-10 w-full">
            <SelectValue placeholder="Elige una categoría" />
          </SelectTrigger>
          <SelectContent position="popper" className="max-h-80">
            <SelectGroup>
              <SelectLabel>Gastos</SelectLabel>
              {EXPENSE_CATEGORY_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>Ingresos (depósitos)</SelectLabel>
              {INCOME_CATEGORY_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <p className="text-[0.8125rem] text-muted-foreground">
          Las de gasto aplican a compras y gastos; las de ingreso, a depósitos.
        </p>
      </div>

      <div aria-live="polite" className="min-h-10 text-sm">
        {!category ? null : preview.isPending ? (
          <p className="text-muted-foreground">Contando movimientos…</p>
        ) : preview.isError ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
            {errorMessage(preview.error)}
          </p>
        ) : (
          <p className="rounded-lg bg-muted px-3 py-2">{previewText(preview.data, category)}</p>
        )}
      </div>

      {apply.isError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage(apply.error)}
        </p>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          aria-disabled={!canApply || apply.isPending || undefined}
          onClick={() => {
            if (canApply && !apply.isPending) apply.mutate();
          }}
        >
          {apply.isPending ? 'Asignando…' : 'Asignar'}
        </Button>
      </DialogFooter>
    </div>
  );
}
