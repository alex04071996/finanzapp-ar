import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { MovementDto } from '@finanzapp/contracts';
import { movementsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { afterOperation } from '@/lib/queries';
import { NO_JOB, SelectField, useJobOptions } from './forms/fields';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-2 — ligar un gasto o una compra YA REGISTRADOS (p. ej., la mercancía
// que luego se vendió) a un trabajo o venta, desde el detalle. Como la
// categoría: se guarda al elegir (PATCH /api/movements/:source/:id/job) y
// funciona aunque el movimiento esté bloqueado, porque no mueve saldos. El gasto
// sigue siendo uno solo: solo cuenta además como costo de esa venta.
// ─────────────────────────────────────────────────────────────────────────

export function JobLinkPicker({ m }: { m: MovementDto }) {
  const qc = useQueryClient();
  const { options, loading } = useJobOptions(m.job ?? null);
  const [value, setValue] = useState<string>(m.job?.id ?? NO_JOB);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (v: string) => movementsApi.setJob(m.source, m.id, { job_id: v === NO_JOB ? null : v }),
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

  if (!loading && options.length === 1) return null; // sin trabajos ni ventas
  const hint = save.isPending ? 'Guardando…' : saved ? 'Guardado.' : 'Se guarda al elegirlo. Cuenta como costo de esa venta o trabajo; no mueve saldos ni duplica el gasto.';
  return (
    <SelectField
      label="Trabajo o venta"
      value={value}
      onChange={change}
      options={options}
      loading={loading}
      placeholder="Ninguno"
      error={save.isError ? errorMessage(save.error) : undefined}
      hint={<span aria-live="polite">{hint}</span>}
    />
  );
}
