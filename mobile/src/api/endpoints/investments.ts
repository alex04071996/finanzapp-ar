import { apiClient } from '../client';
import type { TermInvestment, TermInvestmentsResponse } from '@finanzapp/contracts';

// Fase 10a-1 — inversiones a plazo en el móvil: SOLO lectura (se gestionan en la web).
export const investmentsApi = {
  async list(): Promise<TermInvestmentsResponse> {
    const { data } = await apiClient.get<TermInvestmentsResponse>('/api/investments', { params: { status: 'all' } });
    return data;
  },
  async detail(id: string): Promise<TermInvestment> {
    const { data } = await apiClient.get<TermInvestment>(`/api/investments/${encodeURIComponent(id)}`);
    return data;
  },
};
