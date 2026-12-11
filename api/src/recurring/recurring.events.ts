// Fase 8a-1 — evento de archivado de una cuenta o tarjeta: sus plantillas
// recurrentes activas se pausan con alerta (RecurringTemplatesService).
export const RECURRING_SOURCE_ARCHIVED = 'recurring.source.archived';

export interface RecurringSourceArchived {
  userId: string;
  accountId?: string;
  cardId?: string;
  name: string;
}
