import { useQuery } from '@tanstack/react-query';
import type { BrokersResponse } from '@finanzapp/contracts';
import { brokersApi } from '@/api/endpoints/brokers';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 10b — bolsa (solo lectura): en línea GET /api/brokers; sin conexión, la
// sección `brokers` del paquete (null con un servidor < v1.21.0).
export function useBrokers() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.BROKERS, queryFn: brokersApi.list, enabled: !offline });
  const cached: BrokersResponse | null = bundle?.brokers ?? null;
  const data: BrokersResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}
