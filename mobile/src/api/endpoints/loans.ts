import { apiClient } from '../client';
import type { LoanDetail, LoanGiven, LoansGivenResponse, LoansResponse } from '@finanzapp/contracts';

// Fase 9-1 — préstamos en el móvil: SOLO lectura (se gestionan en la web).
export const loansApi = {
  async list(): Promise<LoansResponse> {
    const { data } = await apiClient.get<LoansResponse>('/api/loans');
    return data;
  },
  async detail(id: string): Promise<LoanDetail> {
    const { data } = await apiClient.get<LoanDetail>(`/api/loans/${encodeURIComponent(id)}`);
    return data;
  },
  // Fase 9-2: otorgados (solo lectura).
  async givenList(): Promise<LoansGivenResponse> {
    const { data } = await apiClient.get<LoansGivenResponse>('/api/loans/given');
    return data;
  },
  async givenDetail(id: string): Promise<LoanGiven> {
    const { data } = await apiClient.get<LoanGiven>(`/api/loans/given/${encodeURIComponent(id)}`);
    return data;
  },
};
