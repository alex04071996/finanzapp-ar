import { apiClient } from '../client';
import type { AppearancePreference, UpdateAppearanceRequest } from '@finanzapp/contracts';

// Fase 12-2: apariencia por usuario (modo y acento), compartida con la web. Solo en línea.
export const preferencesApi = {
  async updateAppearance(body: UpdateAppearanceRequest): Promise<AppearancePreference> {
    const { data } = await apiClient.put<AppearancePreference>('/api/preferences/appearance', body);
    return data;
  },
};
