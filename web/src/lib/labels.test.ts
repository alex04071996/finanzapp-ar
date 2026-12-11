import { describe, expect, it } from 'vitest';
import * as shared from '@finanzapp/labels';
import * as api from '../../../api/src/common/category-labels';
import { movementChip } from './labels';
import type { MovementDto } from '@finanzapp/contracts';

// Fase 7a-1 — las etiquetas viven en @finanzapp/labels (web y móvil); el API
// conserva una copia para el Excel. Esta prueba garantiza que sean idénticas.
describe('etiquetas de categorías', () => {
  it('la copia del API coincide con @finanzapp/labels (valores, orden y textos)', () => {
    expect(Object.entries(api.EXPENSE_CATEGORY_LABELS)).toEqual(shared.EXPENSE_CATEGORY_OPTIONS.map((o) => [o.value, o.label]));
    expect(Object.entries(api.INCOME_CATEGORY_LABELS)).toEqual(shared.INCOME_CATEGORY_OPTIONS.map((o) => [o.value, o.label]));
    expect(api.TERM_TYPE_LABELS).toEqual(shared.TERM_TYPE_LABELS); // Fase 10a-1
    expect(api.TERM_STATUS_LABELS).toEqual(shared.TERM_STATUS_LABELS);
    expect(api.PROPERTY_TYPE_LABELS).toEqual(shared.PROPERTY_TYPE_LABELS); // Fase 10a-2
    expect(api.PROPERTY_STATUS_LABELS).toEqual(shared.PROPERTY_STATUS_LABELS);
    expect(api.VALUATION_SOURCE_LABELS).toEqual(shared.VALUATION_SOURCE_LABELS);
    expect(api.RENTAL_STATUS_LABELS).toEqual(shared.RENTAL_STATUS_LABELS);
    expect(api.INSTRUMENT_TYPE_LABELS).toEqual(shared.INSTRUMENT_TYPE_LABELS); // Fase 10b
    expect(api.INSTRUMENT_MARKET_LABELS).toEqual(shared.INSTRUMENT_MARKET_LABELS);
    expect(api.TRADE_SIDE_LABELS).toEqual(shared.TRADE_SIDE_LABELS);
    expect(api.PRICE_SOURCE_LABELS).toEqual(shared.PRICE_SOURCE_LABELS);
    expect(api.BROKER_CASH_KIND_LABELS).toEqual(shared.BROKER_CASH_KIND_LABELS);
    expect(api.CATEGORY_LABELS).toEqual(shared.CATEGORY_LABELS);
    expect(api.JOB_STATUS_LABELS).toEqual(shared.JOB_STATUS_LABELS); // Fase 11-1
    expect(api.JOB_KIND_LABELS).toEqual(shared.JOB_KIND_LABELS); // Fase 11-2
    expect(api.DEFAULT_SOURCE_BY_KIND).toEqual(shared.DEFAULT_SOURCE_BY_KIND);
    expect(api.EXTRA_INCOME_CATEGORIES).toEqual(shared.EXTRA_INCOME_CATEGORIES);
    expect(api.UNCATEGORIZED_LABEL).toBe(shared.UNCATEGORIZED_LABEL);
  });

  it('grupos disjuntos y validadores', () => {
    const exp = shared.EXPENSE_CATEGORY_OPTIONS.map((o) => o.value as string);
    const inc = shared.INCOME_CATEGORY_OPTIONS.map((o) => o.value as string);
    expect(exp.filter((v) => inc.includes(v))).toEqual([]);
    expect(shared.isExpenseCategory('COMISIONES_INTERESES')).toBe(true);
    expect(shared.isIncomeCategory('NOMINA')).toBe(true);
    expect(shared.isExpenseCategory('NOMINA')).toBe(false);
    expect(shared.isIncomeCategory('RENDIMIENTOS')).toBe(false); // derivada: no se elige
    expect(shared.categoryLabel('RENDIMIENTOS')).toBe('Rendimientos');
    expect(shared.categoryLabel(null)).toBe('Sin categoría');
    expect(shared.categoryLabel('DESCONOCIDA')).toBe('DESCONOCIDA');
  });

  it('chip de la tabla: categoría efectiva, "Sin categoría" o el tipo', () => {
    const m = (over: Partial<MovementDto>) => ({ kind: 'expense', category: null, categorizable: true, ...over }) as MovementDto;
    expect(movementChip(m({ category: 'SUPERMERCADO' }))).toBe('Supermercado');
    expect(movementChip(m({ kind: 'income', category: 'NOMINA' }))).toBe('Nómina');
    expect(movementChip(m({}))).toBe('Sin categoría');
    expect(movementChip(m({ kind: 'interest', category: 'RENDIMIENTOS', categorizable: false }))).toBe('Rendimientos');
    expect(movementChip(m({ kind: 'adjustment', category: 'COMISIONES_INTERESES', categorizable: false }))).toBe('Comisiones e intereses');
    expect(movementChip(m({ kind: 'adjustment', categorizable: false }))).toBe('Ajuste con el banco');
    expect(movementChip(m({ kind: 'transfer', categorizable: false }))).toBe('Traspaso');
  });
});
