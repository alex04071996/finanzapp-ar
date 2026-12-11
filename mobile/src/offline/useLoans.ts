import { useQuery } from '@tanstack/react-query';
import type { LoanDetail, LoanGiven, LoansGivenResponse, LoansResponse } from '@finanzapp/contracts';
import { loansApi } from '@/api/endpoints/loans';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData } from './runtime';

// Fase 9-1 — préstamos en el móvil (solo lectura): en línea GET /api/loans y
// /api/loans/:id; sin conexión, la sección `loans` del paquete (lista + detalles).
export function useLoans() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.LOANS, queryFn: loansApi.list, enabled: !offline });
  const cached: LoansResponse | null = bundle?.loans ? { items: bundle.loans.items, totals: bundle.loans.totals } : null;
  const data: LoansResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return {
    data,
    offline,
    loading: !offline && q.isLoading && !data,
    refetch: () => q.refetch(),
    unavailable: offline && !bundle?.loans, // paquete de un servidor < v1.17.0
  };
}

export function useLoanDetail(id: string) {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.LOANS, id], queryFn: () => loansApi.detail(id), enabled: !offline && Boolean(id) });
  const cached: LoanDetail | null = bundle?.loans?.details.find((d) => d.id === id) ?? null;
  const data: LoanDetail | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}

// Fase 9-2 — otorgados: en línea GET /api/loans/given; sin conexión, `loans.given` del paquete.
export function useLoansGiven() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.LOANS, 'given'], queryFn: loansApi.givenList, enabled: !offline });
  const cached: LoansGivenResponse | null = bundle?.loans?.given ?? null;
  const data: LoansGivenResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch(), unavailable: offline && !cached };
}

export function useLoanGivenDetail(id: string) {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.LOANS, 'given', id], queryFn: () => loansApi.givenDetail(id), enabled: !offline && Boolean(id) });
  const cached: LoanGiven | null = bundle?.loans?.given?.items.find((g) => g.id === id) ?? null;
  const data: LoanGiven | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}
