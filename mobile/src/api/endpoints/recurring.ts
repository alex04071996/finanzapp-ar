import { apiClient } from '../client';
import type { PendingOccurrencesResponse } from '@finanzapp/contracts';

// Fase 8a-1 — recurrentes en el móvil: solo la lista por confirmar (las
// plantillas se gestionan en la web). Confirmar/omitir van por la cola offline
// (submitRegistration) con su Idempotency-Key.
export const recurringApi = {
  async pending(): Promise<PendingOccurrencesResponse> {
    const { data } = await apiClient.get<PendingOccurrencesResponse>('/api/recurring/occurrences');
    return data;
  },
};

export const confirmEndpoint = (templateId: string, date: string) => `/api/recurring/templates/${templateId}/occurrences/${date}/confirm`;
export const skipEndpoint = (templateId: string, date: string) => `/api/recurring/templates/${templateId}/occurrences/${date}/skip`;
