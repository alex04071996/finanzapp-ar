import { apiClient } from '../client';
import type { PlansResponse } from '@finanzapp/contracts';

// Fase 8b-1 — metas en el móvil: SOLO lectura (se gestionan en la web).
export const plansApi = {
  async list(): Promise<PlansResponse> {
    const { data } = await apiClient.get<PlansResponse>('/api/plans');
    return data;
  },
};
