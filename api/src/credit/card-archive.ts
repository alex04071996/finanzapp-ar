import { cardArchived } from '../common/rejection';

// Fix H1: una tarjeta archivada conserva todo su historial, pero no admite
// operaciones (cargos, pagos, cashback, edición) hasta restaurarla.
export const CARD_ARCHIVED_MESSAGE = 'La tarjeta está archivada; restáurala para operar con ella';

export function assertActiveCard(card: { archivedAt: Date | null }): void {
  if (card.archivedAt) throw cardArchived(CARD_ARCHIVED_MESSAGE);
}
