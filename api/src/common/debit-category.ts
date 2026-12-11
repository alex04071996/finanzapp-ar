import type { DebitTxType, IncomeCategory, TransactionCategory } from '@prisma/client';
import { CATEGORY_LABELS, isExpenseCategory, isIncomeCategory } from './category-labels';
import { validationError } from './rejection';

// Fase 7a-1 — columnas de categoría de una fila de débito. Un gasto lleva
// categoría de gasto (`category`); un depósito, de ingreso (`incomeCategory`); el
// resto, ninguna (CHECK debit_transactions_category_type_chk).
export interface DebitCategoryData {
  category: TransactionCategory | null;
  incomeCategory: IncomeCategory | null;
}

export const NO_CATEGORY: DebitCategoryData = { category: null, incomeCategory: null };

export const MSG_INCOME_ON_EXPENSE = 'Un gasto lleva una categoría de gasto, no de ingreso';
export const MSG_EXPENSE_ON_INCOME = 'Un depósito lleva una categoría de ingreso, no de gasto';
export const MSG_NOT_CATEGORIZABLE = 'Este movimiento no lleva categoría (solo gastos y depósitos)';
export const MSG_DERIVED = 'Los rendimientos se clasifican solos; elige otra categoría';

// Categoría elegida → columnas, validando que corresponda al tipo (400 VALIDATION_ERROR).
// null/undefined → sin categoría.
export function debitCategoryData(type: DebitTxType | 'expense' | 'deposit', value: string | null | undefined): DebitCategoryData {
  if (value === null || value === undefined) return NO_CATEGORY;
  if (value === 'RENDIMIENTOS') throw validationError(MSG_DERIVED);
  if (!(value in CATEGORY_LABELS)) throw validationError(`Categoría desconocida: ${value}`);
  if (type === 'expense') {
    if (!isExpenseCategory(value)) throw validationError(MSG_INCOME_ON_EXPENSE);
    return { category: value as TransactionCategory, incomeCategory: null };
  }
  if (type === 'deposit') {
    if (!isIncomeCategory(value)) throw validationError(MSG_EXPENSE_ON_INCOME);
    return { category: null, incomeCategory: value as IncomeCategory };
  }
  throw validationError(MSG_NOT_CATEGORIZABLE);
}
