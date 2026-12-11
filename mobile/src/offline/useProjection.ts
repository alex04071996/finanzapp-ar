import { useQuery } from '@tanstack/react-query';
import type { ProjectionResponse } from '@finanzapp/contracts';
import { projectionApi } from '@/api/endpoints/projection';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 8b-2 — proyección en el móvil (solo lectura): en línea GET /api/projection?horizon=3;
// sin conexión, la sección `projection` del paquete en caché.
export function useProjection() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.PROJECTION, queryFn: projectionApi.get, enabled: !offline });
  const data: ProjectionResponse | null = (offline ? bundle?.projection : (q.data ?? bundle?.projection)) ?? null;
  return { data, offline };
}
