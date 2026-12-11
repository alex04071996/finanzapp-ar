import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PendingOccurrence, RecurringTemplate } from '@finanzapp/contracts';
import { recurringApi } from '@/api/endpoints/recurring';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData, usePendings, useSyncStore } from './runtime';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — "Por confirmar" en el móvil: en línea, GET /api/recurring/
// occurrences; sin conexión, la sección `recurring` del paquete en caché. Lo que
// ya está en la cola (confirmar/omitir sin enviar) no se vuelve a mostrar.
// ─────────────────────────────────────────────────────────────────────────

const key = (templateId: string | null, date: string | null) => `${templateId}:${date}`;

export function useRecurringPending() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.RECURRING_PENDING, queryFn: recurringApi.pending, enabled: !offline });
  const { all } = usePendings();
  const queued = useMemo(
    () => new Set(all.filter((p) => p.type === 'recurring_confirm' || p.type === 'recurring_skip').map((p) => key(p.templateId, p.dueDate))),
    [all],
  );
  const source: PendingOccurrence[] = (offline ? bundle?.recurring?.pending : q.data?.items) ?? [];
  const items = source.filter((o) => !queued.has(key(o.template_id, o.due_date)));
  return {
    items,
    offline,
    loading: !offline && q.isLoading,
    error: !offline && q.isError ? q.error : null,
    refetch: () => q.refetch(),
    // Sin conexión y sin caché de recurrentes (paquete de un servidor < v1.13.0).
    unavailable: offline && !bundle?.recurring,
  };
}

// Plantilla por id: de la lista por confirmar o de la caché (también para fechas
// futuras que llegan por un aviso y aún no se generan).
export function useRecurringTemplate(templateId: string | undefined, pending: PendingOccurrence[]): RecurringTemplate | null {
  const cached = useSyncStore((s) => s.bundle?.recurring?.templates);
  if (!templateId) return null;
  return pending.find((o) => o.template_id === templateId)?.template ?? cached?.find((t) => t.id === templateId) ?? null;
}
