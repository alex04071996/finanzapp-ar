import { apiClient } from '../client';
import type { SummaryResponse } from '@finanzapp/contracts';

export const summaryApi = {
  async get(): Promise<SummaryResponse> {
    const { data } = await apiClient.get<SummaryResponse>('/api/summary');
    return data;
  },
};
