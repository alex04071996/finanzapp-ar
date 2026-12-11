import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import type { NearCutoffTransaction } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { nearCutoffAssignments, type CutoffChoice } from './logic';

// Compras cerca del corte (Fix I): el usuario confirma a qué ciclo pertenece cada
// una (por omisión, al anterior). La confirmación queda guardada en el servidor.
export function NearCutoffBanner({ cardId, items, onDone }: { cardId: string; items: NearCutoffTransaction[]; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const [choices, setChoices] = useState<Record<string, CutoffChoice>>({});
  const m = useMutation({
    mutationFn: () => creditApi.resolveNearCutoff(cardId, nearCutoffAssignments(items, choices)),
    onSuccess: async () => {
      await afterOperation(qc);
      onDone('Compras asignadas a su ciclo');
    },
  });
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="near-cutoff-title" className="flex flex-col gap-3 rounded-card border border-warning/50 bg-warning/5 px-6 py-5">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
        <div>
          <h2 id="near-cutoff-title" className="text-base font-semibold">
            Verifica las compras cerca del corte
          </h2>
          <p className="text-sm text-muted-foreground">
            Estas compras pueden pertenecer al ciclo anterior o al actual. Confirma cuál es correcto.
          </p>
        </div>
      </div>
      <ul className="grid gap-2">
        {items.map((t) => {
          const val = choices[t.id] ?? 'previous';
          return (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{t.description}</p>
                <p className="num text-[0.8125rem] text-muted-foreground">
                  {fmt.money(t.amount)} · {dmy(t.transaction_date)}
                </p>
              </div>
              <fieldset className="flex gap-1.5">
                <legend className="sr-only">Ciclo de {t.description}</legend>
                {(['previous', 'current'] as const).map((c) => (
                  <label
                    key={c}
                    className={cn(
                      'inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                      val === c ? 'border-transparent bg-primary text-primary-foreground' : 'border-control hover:bg-muted',
                    )}
                  >
                    <input
                      type="radio"
                      name={`cutoff-${t.id}`}
                      className="sr-only"
                      checked={val === c}
                      onChange={() => setChoices((p) => ({ ...p, [t.id]: c }))}
                    />
                    {c === 'previous' ? 'Ciclo anterior' : 'Ciclo actual'}
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ul>
      {m.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(m.error)}
        </p>
      )}
      <Button
        className="self-end aria-disabled:cursor-progress aria-disabled:opacity-70"
        aria-disabled={m.isPending || undefined}
        onClick={() => {
          if (!m.isPending) m.mutate();
        }}
      >
        {m.isPending ? 'Guardando…' : 'Confirmar asignación'}
      </Button>
    </section>
  );
}
