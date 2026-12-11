import { apiClient } from '../client';
import type { ProjectionResponse } from '@finanzapp/contracts';

// Fase 8b-2 — proyección en el móvil: SOLO lectura (horizonte de 3 meses, igual que el paquete).
export const projectionApi = {
  async get(): Promise<ProjectionResponse> {
    const { data } = await apiClient.get<ProjectionResponse>('/api/projection?horizon=3');
    return data;
  },
};
