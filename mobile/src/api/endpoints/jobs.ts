import { apiClient } from '../client';
import type { ClientsResponse, JobDetail, JobsResponse } from '@finanzapp/contracts';

// Fase 11-1 — ingresos extra en el móvil: lectura (la gestión es en la web). El cobro
// y la venta rápida se registran por la cola (offline/runtime + jobKey).
export { jobPaymentEndpoint, QUICK_SALE_ENDPOINT } from '@/offline/jobKey';

export const jobsApi = {
  async list(): Promise<JobsResponse> {
    const { data } = await apiClient.get<JobsResponse>('/api/jobs?status=all');
    return data;
  },
  async detail(id: string): Promise<JobDetail> {
    const { data } = await apiClient.get<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`);
    return data;
  },
  async clients(): Promise<ClientsResponse> {
    const { data } = await apiClient.get<ClientsResponse>('/api/clients');
    return data;
  },
};
