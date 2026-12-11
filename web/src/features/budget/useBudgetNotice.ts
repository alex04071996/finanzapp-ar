import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { budgetQuery } from '@/lib/queries';
import { budgetNotice, thresholdCrossings } from './logic';

// Fase 8a-2 — aviso NO bloqueante al registrar un gasto que cruza un umbral.
// El estado "antes" es el avance del mes en curso en caché; se calcula al
// enviar (después del guardado la caché se invalida) y se agrega al mensaje de
// éxito en una segunda línea (`\n`), que el diálogo de registro resalta.
export const NOTICE_SEPARATOR = '\n';

export function useBudgetNotice(enabled: boolean) {
  const q = useQuery({ ...budgetQuery(), enabled, staleTime: 30_000 });
  const pending = useRef<string | null>(null);
  return {
    /** Al enviar: guarda el aviso que tocaría si el registro se guarda. */
    prepare(entry: { category: string | null; amount: number; date: string }) {
      const b = q.data;
      pending.current = b && entry.date.slice(0, 7) === b.current_month ? budgetNotice(thresholdCrossings(b, [entry])) : null;
    },
    /** Mensaje de éxito + aviso (si lo hay). */
    withNotice(message: string): string {
      const n = pending.current;
      pending.current = null;
      return n ? `${message}${NOTICE_SEPARATOR}${n}` : message;
    },
  };
}
