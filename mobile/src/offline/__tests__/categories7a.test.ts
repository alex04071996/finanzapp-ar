import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as copy from '../../constants/categoryLabels';
import {
  CATEGORY_LABELS,
  EXPENSE_CATEGORY_OPTIONS,
  INCOME_CATEGORY_OPTIONS,
  categoryLabel,
  isExpenseCategory,
  isIncomeCategory,
} from '../../../../packages/labels/src/index';
import { accountDeltaCents, parsePending } from '../pendingEffects';
import type { PendingOp } from '../types';

// Fase 7a-1 — la categoría viaja en el pendiente (registro sin conexión) y no
// cambia los efectos sobre saldos; las etiquetas son constantes locales.
const op = (type: PendingOp['type'], body: object): PendingOp => ({
  id: 'p1', user_id: 'u', type, method: 'POST', endpoint: '/api/debit/transactions', body: JSON.stringify(body),
  created_at: '2026-11-25T10:00:00.000Z', status: 'pendiente', attempts: 0,
  last_error_code: null, last_error_message: null, last_attempt_at: null,
});

describe('categorías sin conexión (Fase 7a-1)', () => {
  it('la copia del móvil es idéntica a @finanzapp/labels (código y valores)', () => {
    const body = (f: string) => {
      const src = readFileSync(f, 'utf8');
      return src.slice(src.indexOf('import type {')); // sin el comentario de cabecera
    };
    expect(body(join(__dirname, '../../constants/categoryLabels.ts'))).toBe(body(join(__dirname, '../../../../packages/labels/src/index.ts')));
    expect(copy.CATEGORY_LABELS).toEqual(CATEGORY_LABELS);
    expect(copy.EXPENSE_CATEGORY_OPTIONS).toEqual(EXPENSE_CATEGORY_OPTIONS);
    expect(copy.INCOME_CATEGORY_OPTIONS).toEqual(INCOME_CATEGORY_OPTIONS);
  });

  it('el pendiente conserva la categoría y el saldo proyectado no depende de ella', () => {
    const body = { account_id: 'A', type: 'expense', amount: 50, description: 'Súper', transaction_date: '2026-11-25' };
    const withCat = parsePending(op('debit_expense', { ...body, category: 'SUPERMERCADO' }));
    const without = parsePending(op('debit_expense', body));
    expect(withCat.category).toBe('SUPERMERCADO');
    expect(without.category).toBeNull();
    expect(accountDeltaCents([withCat], 'A')).toBe(accountDeltaCents([without], 'A'));
    const dep = parsePending(op('debit_deposit', { account_id: 'A', type: 'deposit', amount: 10, description: 'Sueldo', transaction_date: '2026-11-25', category: 'NOMINA' }));
    expect(categoryLabel(dep.category)).toBe('Nómina');
  });

  it('opciones locales: gasto (con Comisiones e intereses) e ingreso; etiqueta tolerante', () => {
    expect(EXPENSE_CATEGORY_OPTIONS.map((o) => o.value)).toContain('COMISIONES_INTERESES');
    expect(INCOME_CATEGORY_OPTIONS.map((o) => o.value)).toEqual(['NOMINA', 'TRABAJO_INDEPENDIENTE', 'REEMBOLSO', 'VENTA', 'REGALO', 'OTRO_INGRESO', 'RENTAS']); // Fase 10a-2: + Rentas
    expect(isExpenseCategory('NOMINA')).toBe(false);
    expect(isIncomeCategory('NOMINA')).toBe(true);
    expect(CATEGORY_LABELS.RENDIMIENTOS).toBe('Rendimientos');
    expect(categoryLabel('VALOR_FUTURO')).toBe('VALOR_FUTURO'); // servidor más nuevo: no rompe
  });
});
