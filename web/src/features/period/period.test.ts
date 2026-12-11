import { describe, expect, it } from 'vitest';
import { classificationsToSave, difference, periodName, reportedError } from './logic';

describe('Corte mensual — lógica (Fase 3c-4)', () => {
  it('saldo reportado: obligatorio, ≥ 0 con 2 decimales (0 permitido)', () => {
    expect(reportedError('')).toMatch(/saldo real/);
    expect(reportedError('0')).toBeUndefined();
    expect(reportedError('1,234.50')).toBeUndefined();
    expect(reportedError('-5')).toMatch(/≥ 0/);
    expect(reportedError('1.234')).toMatch(/2 decimales/);
  });

  it('diferencia a centavos', () => {
    expect(difference(860, 850)).toBe(10);
    expect(difference(0.3, 0.1)).toBe(0.2);
  });

  it('guarda SOLO lo clasificado (con diferencia y con selección); nota opcional', () => {
    const rows = [
      { account_id: 'a', has_difference: true },
      { account_id: 'b', has_difference: true },
      { account_id: 'c', has_difference: false },
    ];
    expect(classificationsToSave(rows, { a: 'unregistered_expense', b: '', c: 'undefined' }, { a: '  café  ', b: 'x' })).toEqual([
      { accountId: 'a', body: { difference_type: 'unregistered_expense', notes: 'café' } },
    ]);
    expect(classificationsToSave(rows, {}, {})).toEqual([]);
  });

  it('nombre del periodo', () => {
    expect(periodName(11, 2026)).toBe('noviembre 2026');
  });
});

describe('fechas de instantes (cerrado el, creado el)', async () => {
  const { dmyInstant } = await import('@/lib/dates');
  it('usa la fecha civil de la instancia, no la UTC', () => {
    expect(dmyInstant('2026-11-24T01:21:00.000Z', 'America/Mexico_City')).toBe('23/11/2026');
    expect(dmyInstant('2026-11-24T07:00:00.000Z', 'America/Mexico_City')).toBe('24/11/2026');
  });
});
