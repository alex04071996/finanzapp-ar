import { describe, expect, it } from 'vitest';
import {
  dateError,
  descriptionError,
  moneyError,
  parseMoney,
  paymentSuggestion,
  validateCredit,
  validateCreditEdit,
  validateDebit,
  validateDebitEdit,
  validatePayment,
  validateTransfer,
  type CreditFormState,
} from './validation';

// Equivalencia con los DTO del backend (class-validator) — Fase 3c-1.
describe('validaciones de los formularios de registro', () => {
  it('dinero: número con ≤ 2 decimales y > 0 (@IsNumber maxDecimalPlaces 2 + @IsPositive), enviado como number', () => {
    expect(parseMoney('1234.5')).toBe(1234.5);
    expect(parseMoney(' 1,234.50 ')).toBe(1234.5);
    expect(parseMoney('12.345')).toBeNull();
    expect(parseMoney('1.234,50')).toBeNull(); // coma decimal no (es-MX)
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(moneyError('')).toMatch(/obligatorio/);
    expect(moneyError('0')).toMatch(/mayor a 0/);
    expect(moneyError('0.00')).toMatch(/mayor a 0/);
    expect(moneyError('0.01')).toBeUndefined();
    expect(moneyError('3.999')).toMatch(/2 decimales/);
  });

  it('descripción: obligatoria y ≤ 255 (@IsNotEmpty @MaxLength(255)); fecha civil real (YYYY-MM-DD)', () => {
    expect(descriptionError('   ')).toMatch(/obligatoria/);
    expect(descriptionError('a'.repeat(255))).toBeUndefined();
    expect(descriptionError('a'.repeat(256))).toMatch(/255/);
    expect(dateError('2026-11-23')).toBeUndefined();
    expect(dateError('2026-02-29')).toMatch(/válida/);
    expect(dateError('23/11/2026')).toMatch(/válida/);
  });

  it('gasto/depósito de débito: cuerpo del contrato con type y monto numérico', () => {
    const ok = validateDebit({ account_id: 'acc', amount: '1,000.5', description: ' Renta ', transaction_date: '2026-11-01', category: '' }, 'expense');
    expect(ok).toEqual({
      ok: true,
      value: { account_id: 'acc', type: 'expense', amount: 1000.5, description: 'Renta', transaction_date: '2026-11-01' },
    });
    // Fase 7a-1: categoría opcional.
    const withCat = validateDebit({ account_id: 'acc', amount: '5', description: 'Sueldo', transaction_date: '2026-11-01', category: 'NOMINA' }, 'deposit');
    expect(withCat.ok && withCat.value.category).toBe('NOMINA');
    const bad = validateDebit({ account_id: '', amount: 'x', description: '', transaction_date: '', category: '' }, 'deposit');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['account_id', 'amount', 'description', 'transaction_date']);
    // Edición: '' quita la categoría (null).
    expect(validateDebitEdit({ amount: '20', description: 'x', transaction_date: '2026-11-02', category: '' })).toEqual({
      ok: true,
      value: { amount: 20, description: 'x', transaction_date: '2026-11-02', category: null },
    });
  });

  const credit = (over: Partial<CreditFormState> = {}): CreditFormState => ({
    card_id: 'card', amount: '1200', description: 'Laptop', transaction_date: '2026-11-20',
    is_installment: false, total_installments: '', has_cashback: false, cashback_percentage: '', category: '', ...over,
  });

  it('compra: meses ≥ 2 enteros y cashback 0.01–100 solo si están activos; categoría opcional', () => {
    expect(validateCredit(credit())).toEqual({
      ok: true,
      value: { card_id: 'card', amount: 1200, description: 'Laptop', transaction_date: '2026-11-20', is_installment: false, has_cashback: false },
    });
    const full = validateCredit(credit({ is_installment: true, total_installments: '6', has_cashback: true, cashback_percentage: '1.5', category: 'TECNOLOGIA' }));
    expect(full.ok && full.value).toMatchObject({ total_installments: 6, cashback_percentage: 1.5, category: 'TECNOLOGIA' });
    const bad = validateCredit(credit({ is_installment: true, total_installments: '1', has_cashback: true, cashback_percentage: '101' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.total_installments).toMatch(/al menos 2/);
      expect(bad.errors.cashback_percentage).toMatch(/entre 0.01 y 100/);
    }
    // Desactivados: sus campos no se validan ni se envían.
    expect(validateCredit(credit({ total_installments: 'abc', cashback_percentage: 'x' })).ok).toBe(true);
    // Edición: sin card_id en el cuerpo.
    const edit = validateCreditEdit(credit({ card_id: '' }));
    expect(edit.ok && 'card_id' in edit.value).toBe(false);
  });

  it('traspaso: origen ≠ destino', () => {
    const same = validateTransfer({ from_account_id: 'a', to_account_id: 'a', amount: '10', transaction_date: '2026-11-01' });
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.errors.to_account_id).toMatch(/distintas/);
    expect(validateTransfer({ from_account_id: 'a', to_account_id: 'b', amount: '10', transaction_date: '2026-11-01' })).toEqual({
      ok: true,
      value: { from_account_id: 'a', to_account_id: 'b', amount: 10, transaction_date: '2026-11-01' },
    });
  });

  it('pago de tarjeta: > 0, ≤ deuda total y cuenta obligatoria; sugerencia y texto como el móvil', () => {
    expect(validatePayment({ card_id: 'c', amount: '500', debit_account_id: 'a' }, 1307.06)).toEqual({
      ok: true,
      value: { amount_paid: 500, debit_account_id: 'a' },
    });
    const over = validatePayment({ card_id: 'c', amount: '1307.07', debit_account_id: '' }, 1307.06, (n) => `$${n.toFixed(2)}`);
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.errors.amount).toBe('El monto no puede superar la deuda total ($1307.06)');
      expect(over.errors.debit_account_id).toMatch(/cuenta/);
    }
    expect(paymentSuggestion({ deuda_ciclo_anterior: '800.00', deuda_ciclo_actual: '507.06' })).toEqual({
      amount: '800.00', label: 'Pago del ciclo anterior', hasPrevious: true,
    });
    expect(paymentSuggestion({ deuda_ciclo_anterior: '0.00', deuda_ciclo_actual: '507.06' })).toEqual({
      amount: '507.06', label: 'Adelanto al ciclo actual', hasPrevious: false,
    });
  });
});
