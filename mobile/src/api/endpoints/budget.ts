import { apiClient } from '../client';
import type { BudgetMonthResponse } from '@finanzapp/contracts';

// Fase 8a-2 — presupuesto en el móvil: SOLO lectura (se gestiona en la web).
export const budgetApi = {
  async month(): Promise<BudgetMonthResponse> {
    const { data } = await apiClient.get<BudgetMonthResponse>('/api/budget');
    return data;
  },
};
