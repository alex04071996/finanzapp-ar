import { useQuery } from '@tanstack/react-query';
import type { PlansResponse } from '@finanzapp/contracts';
import { plansApi } from '@/api/endpoints/plans';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 8b-1 — metas en el móvil (solo lectura): en línea GET /api/plans; sin
// conexión, la sección `plans` del paquete en caché.
export function usePlans() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.PLANS, queryFn: plansApi.list, enabled: !offline });
  const data: PlansResponse | null = (offline ? bundle?.plans : (q.data ?? bundle?.plans)) ?? null;
  return {
    data,
    offline,
    loading: !offline && q.isLoading && !data,
    refetch: () => q.refetch(),
    unavailable: offline && !bundle?.plans, // paquete de un servidor < v1.15.0
  };
}
