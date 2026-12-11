import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ClientsResponse, JobDetail, JobsResponse } from '@finanzapp/contracts';
import { jobsApi } from '@/api/endpoints/jobs';
import { QUERY_KEYS } from '@/constants/config';
import { useOfflineData, usePendings } from './runtime';
import { jobIdOf } from './jobKey';

// Fase 11-1 — ingresos extra en el móvil (lectura): en línea GET /api/jobs,
// /api/jobs/:id y /api/clients; sin conexión, la sección `jobs` del paquete
// (servidores < v1.23.0 no la mandan: `unavailable`).
export function useJobs() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: QUERY_KEYS.JOBS, queryFn: jobsApi.list, enabled: !offline });
  const cached: JobsResponse | null = bundle?.jobs?.list ?? null;
  const data: JobsResponse | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch(), unavailable: offline && !cached };
}

export function useJobDetail(id: string) {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.JOBS, id], queryFn: () => jobsApi.detail(id), enabled: !offline && Boolean(id) });
  const cached: JobDetail | null = bundle?.jobs?.details[id] ?? null;
  const data: JobDetail | null = (offline ? cached : (q.data ?? cached)) ?? null;
  return { data, offline, loading: !offline && q.isLoading && !data, refetch: () => q.refetch() };
}

export function useClients() {
  const { offline, bundle } = useOfflineData();
  const q = useQuery({ queryKey: [...QUERY_KEYS.JOBS, 'clients'], queryFn: jobsApi.clients, enabled: !offline });
  const cached: ClientsResponse | null = bundle?.jobs?.clients ?? null;
  return { data: (offline ? cached : (q.data ?? cached)) ?? null, offline };
}

/** Trabajos con un cobro en la cola (aún sin enviar): se marcan en la lista. */
export function useJobsWithPending(): Set<string> {
  const { all } = usePendings();
  return useMemo(() => new Set(all.filter((p) => p.type === 'job_payment').map((p) => jobIdOf(p.op.endpoint)).filter((x): x is string => Boolean(x))), [all]);
}
