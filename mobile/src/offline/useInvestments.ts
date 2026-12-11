import { useQuery } from '@tanstack/react-query';
import type { TermInvestment, TermInvestmentsResponse } from '@finanzapp/contracts';
import { investmentsApi } from '@/api/endpoints/investments';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 10a-1 — inversiones a plazo (solo lectura): en línea GET /api/investments y
// /api/investments/:id; sin conexión, la sección `investments` del paquete. Los
// estimados son los del momento en que se generó (se muestran como estimado).
export function useInvestments() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.INVESTMENTS, queryFn: investmentsApi.list, enabled: !offline });
  const cached: TermInvestmentsResponse | null = bundle?.investments ?? null;
  const data: TermInvestmentsResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return {
    data,
    offline,
    loading: !offline && q.isLoading && !data,
    refetch: () => q.refetch(),
    unavailable: offline && !cached, // paquete de un servidor < v1.19.0
  };
}

export function useInvestmentDetail(id: string) {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.INVESTMENTS, id], queryFn: () => investmentsApi.detail(id), enabled: !offline && Boolean(id) });
  const cached: TermInvestment | null = bundle?.investments?.items.find((i) => i.id === id) ?? null;
  const data: TermInvestment | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}
