// ─────────────── Categorías de movimientos (Fase 7a-1) ───────────────
import type { TransactionCategory } from './credit';
import type { MovementSource, MovementsFilter } from './movements';

// Categorías de INGRESO (solo depósitos de débito). Replica el enum IncomeCategory
// de Prisma, en orden. Etiquetas de UI: @finanzapp/labels.
export type IncomeCategory =
  | 'NOMINA'
  | 'TRABAJO_INDEPENDIENTE'
  | 'REEMBOLSO'
  | 'VENTA'
  | 'REGALO'
  | 'OTRO_INGRESO'
  | 'RENTAS'; // Fase 10a-2

// Categoría asignada sola (no se guarda ni se puede asignar): rendimientos.
export type DerivedIncomeCategory = 'RENDIMIENTOS';

// Categoría efectiva de un movimiento (feed, listas, Excel).
//  - Gasto (compra con tarjeta o gasto de débito): TransactionCategory.
//  - Depósito: IncomeCategory. Rendimiento: 'RENDIMIENTOS'.
//  - Ajuste con el banco (crédito) por interés, comisión o IVA: 'COMISIONES_INTERESES'.
export type MovementCategory = TransactionCategory | IncomeCategory | DerivedIncomeCategory;

// Un movimiento del feed (source + id; con operation_id basta cualquier parte).
export interface MovementRef {
  source: MovementSource;
  id: string;
}

// PATCH /api/movements/:source/:id/category — cambia SOLO la categoría. Permitido
// aunque el movimiento esté bloqueado (periodo o ciclo cerrado, cuenta o tarjeta
// archivada): no mueve saldos. Con operation_id aplica a todas sus partes.
// null = quitar. Categoría que no corresponde al tipo → 400 VALIDATION_ERROR;
// movimiento que no se categoriza (traspaso, pago, ajuste, rendimiento) → 400
// VALIDATION_ERROR; inexistente → 404.
export interface UpdateMovementCategoryRequest {
  category: TransactionCategory | IncomeCategory | null;
}

export interface UpdateMovementCategoryResponse {
  source: MovementSource;
  id: string;
  category: MovementCategory | null;
  rows_updated: number; // filas reales (partes de la operación)
}

// POST /api/movements/categorize — clasificación masiva en UNA transacción.
// Exactamente uno de `items` (1..CategorizeMaxSelected) o `filter` (los mismos
// filtros del feed; más de CategorizeMaxFiltered → 422 EXPORT_TOO_LARGE).
// dry_run = true → solo cuenta (para confirmar), no escribe.
export type CategorizeMaxSelected = 1000;
export type CategorizeMaxFiltered = 10000;

export interface CategorizeMovementsRequest {
  category: TransactionCategory | IncomeCategory;
  items?: MovementRef[];
  filter?: MovementsFilter;
  dry_run?: boolean;
}

// Motivos por los que un movimiento no se clasifica:
//  not_categorizable  traspaso, pago de tarjeta, ajuste con el banco o rendimiento
//  wrong_kind         categoría de ingreso en un gasto o de gasto en un depósito
//  not_found          no existe o es de otro usuario
export type CategorizeSkipReason = 'not_categorizable' | 'wrong_kind' | 'not_found';

export interface CategorizeMovementsResponse {
  dry_run: boolean;
  matched: number; // movimientos considerados
  updated: number; // movimientos clasificados (o que se clasificarían)
  skipped: { source: MovementSource; id: string; reason: CategorizeSkipReason }[];
  skipped_by_reason: Record<CategorizeSkipReason, number>;
}
