import { useQuery } from '@tanstack/react-query';
import type { PropertiesResponse, PropertyDetailResponse } from '@finanzapp/contracts';
import { propertiesApi } from '@/api/endpoints/properties';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 10a-2 — inmuebles (solo lectura): en línea GET /api/properties y
// /api/properties/:id; sin conexión, la sección `properties` del paquete.
export function useProperties() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.PROPERTIES, queryFn: propertiesApi.list, enabled: !offline });
  const cached: PropertiesResponse | null = bundle?.properties?.list ?? null;
  const data: PropertiesResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return {
    data,
    offline,
    loading: !offline && q.isLoading && !data,
    refetch: () => q.refetch(),
    unavailable: offline && !cached, // paquete de un servidor < v1.20.0
  };
}

export function usePropertyDetail(id: string) {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.PROPERTIES, id], queryFn: () => propertiesApi.detail(id), enabled: !offline && Boolean(id) });
  const cached: PropertyDetailResponse | null = bundle?.properties?.details[id] ?? null;
  const data: PropertyDetailResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}
