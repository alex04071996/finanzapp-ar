import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import type { IsrRatesResponse } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError } from '@/features/movements/forms/fields';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { investmentsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { afterOperation, isrRatesQuery } from '@/lib/queries';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — tasas de retención de ISR por ejercicio (de la instancia): tasa
// anual sobre el capital, prorrateada por días en el ESTIMADO de cada inversión.
// Cada inversión guarda la tasa con la que se abrió: cambiar aquí solo afecta las
// nuevas (y las que cambien de fechas).
// ─────────────────────────────────────────────────────────────────────────

const RATE = /^\d{1,2}(\.\d{1,4})?$/;

export function IsrRatesSection() {
  const qc = useQueryClient();
  const q = useQuery(isrRatesQuery());
  const [year, setYear] = useState('');
  const [rate, setRate] = useState('');
  const [errors, setErrors] = useState<{ year?: string; rate?: string }>({});
  const done = async (r: IsrRatesResponse) => {
    qc.setQueryData(isrRatesQuery().queryKey, r);
    await afterOperation(qc);
  };
  const save = useMutation({ mutationFn: (v: { year: number; rate: number }) => investmentsApi.upsertIsrRate(v.year, v.rate), onSuccess: done });
  const del = useMutation({ mutationFn: (y: number) => investmentsApi.deleteIsrRate(y), onSuccess: done });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: typeof errors = {};
    const y = Number(year);
    if (!/^\d{4}$/.test(year.trim()) || y < 2000 || y > 2100) errs.year = 'Ejercicio entre 2000 y 2100';
    if (!RATE.test(rate.trim())) errs.rate = 'Tasa entre 0 y 99.9999 %';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({ year: y, rate: Number(rate.trim()) }, { onSuccess: () => (setYear(''), setRate('')) });
  }

  return (
    <Block title="Retención de ISR (inversiones)">
      <p className="text-[0.8125rem] text-muted-foreground">
        Tasa anual sobre el capital de cada ejercicio, según la Ley de Ingresos. Se usa para ESTIMAR el ISR de las inversiones a plazo; al vencer manda lo que realmente
        recibiste.
      </p>
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando tasas" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState>Sin tasas: el ISR estimado será 0.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Tasas de ISR por ejercicio</caption>
          <thead>
            <tr className="text-left text-[0.8125rem] text-muted-foreground">
              <th scope="col" className="py-1 font-normal">
                Ejercicio
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Tasa anual
              </th>
              <th scope="col" className="py-1">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody className="num divide-y divide-border">
            {q.data.items.map((r) => (
              <tr key={r.year}>
                <td className="py-1.5">{r.year}</td>
                <td className="py-1.5 text-right">{Number(r.rate).toFixed(2)} %</td>
                <td className="py-1.5 text-right">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-9 aria-disabled:opacity-70"
                    aria-label={`Quitar el ejercicio ${r.year}`}
                    aria-disabled={del.isPending || undefined}
                    onClick={() => !del.isPending && del.mutate(r.year)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" noValidate>
        <Field label="Ejercicio" error={errors.year}>
          {(a) => <Input {...a} className="h-11 md:h-10 num" inputMode="numeric" placeholder="2028" value={year} onChange={(e) => setYear(e.target.value)} />}
        </Field>
        <Field label="Tasa anual (%)" error={errors.rate}>
          {(a) => <Input {...a} className="h-11 md:h-10 num" inputMode="decimal" placeholder="0.50" value={rate} onChange={(e) => setRate(e.target.value)} />}
        </Field>
        <Button type="submit" size="lg" className="h-11 md:h-10 aria-disabled:opacity-70" aria-disabled={save.isPending || undefined}>
          {save.isPending ? 'Guardando…' : 'Guardar'}
        </Button>
      </form>
      <p className="text-[0.8125rem] text-muted-foreground">Guardar un ejercicio que ya existe cambia su tasa. Las inversiones ya registradas conservan la suya.</p>
      <FormError message={save.isError ? errorMessage(save.error) : del.isError ? errorMessage(del.error) : null} />
    </Block>
  );
}
