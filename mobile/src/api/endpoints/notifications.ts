import { apiClient } from '../client';
import type {
  MarkAllReadResponse,
  Notification,
  ReadByReferenceRequest,
  UnreadNotificationsResponse,
} from '@finanzapp/contracts';

export const notificationsApi = {
  async getUnread(): Promise<UnreadNotificationsResponse> {
    const { data } = await apiClient.get<UnreadNotificationsResponse>(
      '/api/notifications',
    );
    return data;
  },

  async markRead(id: string): Promise<Notification> {
    const { data } = await apiClient.put<Notification>(
      `/api/notifications/${id}/read`,
    );
    return data;
  },

  // Fase 12-1: al tocar un aviso local (leer no resuelve el pendiente).
  async readByReference(body: ReadByReferenceRequest): Promise<MarkAllReadResponse> {
    const { data } = await apiClient.put<MarkAllReadResponse>('/api/notifications/read-by-reference', body);
    return data;
  },

  async markAllRead(): Promise<MarkAllReadResponse> {
    const { data } = await apiClient.put<MarkAllReadResponse>(
      '/api/notifications/read-all',
    );
    return data;
  },
};
