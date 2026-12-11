import { apiClient } from '../client';
import type { PropertiesResponse, PropertyDetailResponse } from '@finanzapp/contracts';

// Fase 10a-2 — inmuebles en el móvil: SOLO lectura (se gestionan en la web; la renta
// se confirma con el flujo de recurrentes).
export const propertiesApi = {
  async list(): Promise<PropertiesResponse> {
    const { data } = await apiClient.get<PropertiesResponse>('/api/properties');
    return data;
  },
  async detail(id: string): Promise<PropertyDetailResponse> {
    const { data } = await apiClient.get<PropertyDetailResponse>(`/api/properties/${encodeURIComponent(id)}`);
    return data;
  },
};
