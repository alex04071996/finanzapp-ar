import { apiClient } from '../client';
import type { BrokersResponse, ExpectedDividendsResponse } from '@finanzapp/contracts';

// Fase 10b — bolsa en el móvil: SOLO lectura (casas de bolsa y posiciones; se
// gestionan en la web). Fase 10b-1: los dividendos esperados se confirman u omiten
// desde el teléfono por la cola offline (submitRegistration, con Idempotency-Key).
export const brokersApi = {
  async list(): Promise<BrokersResponse> {
    const { data } = await apiClient.get<BrokersResponse>('/api/brokers');
    return data;
  },
  async expectedDividends(): Promise<ExpectedDividendsResponse> {
    const { data } = await apiClient.get<ExpectedDividendsResponse>('/api/brokers/expected-dividends');
    return data;
  },
};

export { confirmDividendEndpoint, skipDividendEndpoint } from '@/offline/dividendKey';
