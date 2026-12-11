import { describe, expect, it } from 'vitest';
import { DEFAULT_BASIS, daysBetween, emptyTermForm, fieldsBody, quoteBody, splitReceived, termTypeLabel, validateTermForm, validateTerms } from './logic';

const TODAY = '2026-11-20';
const fixed = { ...emptyTermForm(TODAY), institution: 'Banco', amount: '100000', annual_rate: '10', maturity_date: '2026-12-18', source_account_id: 'a1' };

describe('inversiones a plazo — formulario (Fase 10a-1)', () => {
  it('valida términos, institución y cuenta', () => {
    expect(validateTermForm(fixed, TODAY, false)).toEqual({});
    expect(validateTermForm({ ...fixed, institution: ' ', source_account_id: '' }, TODAY, false)).toMatchObject({ institution: expect.any(String), source_account_id: expect.any(String) });
    expect(validateTermForm({ ...fixed, source_account_id: '' }, TODAY, true)).toEqual({}); // al editar no se exige
    expect(validateTerms({ ...fixed, start_date: '2026-11-21' }, TODAY).start_date).toBeDefined(); // futura
    expect(validateTerms({ ...fixed, maturity_date: '2026-11-20' }, TODAY).maturity_date).toBeDefined();
    expect(validateTerms({ ...fixed, annual_rate: '100' }, TODAY).annual_rate).toBeDefined();
    expect(validateTerms({ ...fixed, amount: '1.234' }, TODAY).amount).toBeDefined();
  });

  it('CETES: títulos enteros, VN y precio menor al nominal; sin monto se pide el precio sugerido', () => {
    const c = { ...fixed, type: 'DESCUENTO' as const, titles: '1000', face_value: '10', amount: '9945.85' };
    expect(validateTerms(c, TODAY)).toEqual({});
    expect(validateTerms({ ...c, amount: '10000' }, TODAY).amount).toBe('El precio debe ser menor al valor nominal total');
    expect(validateTerms({ ...c, titles: '10.5' }, TODAY).titles).toBeDefined();
    expect(validateTerms({ ...c, amount: '' }, TODAY, { amountOptional: true })).toEqual({});
    expect(quoteBody({ ...c, amount: '' })).toMatchObject({ type: 'DESCUENTO', amount: null, titles: 1000, face_value: 10, day_basis: 365 });
    expect(DEFAULT_BASIS.DESCUENTO).toBe(360);
  });

  it('cuerpo de la petición: títulos y VN solo en CETES; nota y nombre vacíos → null', () => {
    expect(fieldsBody(fixed)).toMatchObject({ institution: 'Banco', amount: 100000, annual_rate: 10, titles: null, face_value: null, name: null, note: null });
  });

  it('monto recibido: ganancia → capital + rendimiento; pérdida → solo regresa lo recibido', () => {
    expect(splitReceived('100000.00', '100708.74')).toEqual({ capital: 100000, interest: 708.74, result: 708.74 });
    expect(splitReceived('20000.00', '19800')).toEqual({ capital: 19800, interest: 0, result: -200 });
  });

  it('días y etiquetas (tipo desconocido → neutro)', () => {
    expect(daysBetween('2026-12-15', '2027-01-12')).toBe(28);
    expect(termTypeLabel('DESCUENTO')).toBe('A descuento (CETES)');
    expect(termTypeLabel('OTRO')).toBe('Inversión');
  });
});
