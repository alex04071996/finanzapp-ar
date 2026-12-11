// Categorías de movimientos (Fix A2; Fase 7a-1: también débito). El TIPO vive en
// @finanzapp/contracts y las etiquetas en @finanzapp/labels (compartidas con la
// web; aquí, su copia probada ./categoryLabels). Se re-exportan con los nombres
// que ya usa el móvil.
// Sin conexión se usan estas mismas constantes (no dependen de la caché).
import {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_OPTIONS,
  INCOME_CATEGORY_OPTIONS,
  UNCATEGORIZED_LABEL,
  categoryLabel,
  isExpenseCategory,
  isIncomeCategory,
} from './categoryLabels';
import type { IncomeCategory, MovementCategory, TransactionCategory } from '@finanzapp/contracts';

export type { IncomeCategory, MovementCategory, TransactionCategory };

// Gasto (compras con tarjeta y gastos de débito).
export const CATEGORY_OPTIONS = EXPENSE_CATEGORY_OPTIONS;
export {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_OPTIONS,
  INCOME_CATEGORY_OPTIONS,
  UNCATEGORIZED_LABEL,
  categoryLabel,
  isExpenseCategory,
  isIncomeCategory,
};
