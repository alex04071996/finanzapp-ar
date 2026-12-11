import { apiClient } from '../client';
import type {
  HealthResponse,
  InstanceConfig,
  UpdateConfigRequest,
} from '@finanzapp/contracts';

export const configApi = {
  async getConfig(): Promise<InstanceConfig> {
    const { data } = await apiClient.get<InstanceConfig>('/api/config');
    return data;
  },

  async updateConfig(data: UpdateConfigRequest): Promise<InstanceConfig> {
    const { data: res } = await apiClient.patch<InstanceConfig>(
      '/api/config',
      data,
    );
    return res;
  },

  // Público: valida la conexión al servidor (lo usa el APK). Timeout corto (5s)
  // para no colgar la UI ante servidores lentos/lejanos o inalcanzables.
  async checkHealth(): Promise<HealthResponse> {
    const { data } = await apiClient.get<HealthResponse>('/api/health', {
      timeout: 5000,
    });
    return data;
  },
};
