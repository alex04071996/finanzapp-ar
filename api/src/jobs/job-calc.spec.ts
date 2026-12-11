import { allocateExpected, breakdownError, cents, dec, jobTotals, money, paymentFigures, ZERO } from './job-calc';

// Fase 11-1 — casos calculados A MANO (plan de la fase, paso 6).
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Fase 11-1 — cálculo de ingresos extra (job-calc)', () => {
  const factura = { subtotal: dec('10000'), vat: dec('1600'), isrWithheld: dec('1000'), vatWithheld: dec('1066.67') };

  it('factura: 10 000 + IVA 1 600 − ret. ISR 1 000 − ret. IVA 1 066.67 → neto 9 533.33; IVA neto 533.33; ingreso 9 000.00', () => {
    expect(breakdownError(dec('9533.33'), factura)).toBeNull();
    const f = paymentFigures(dec('9533.33'), factura);
    expect(money(f.vatPayable)).toBe('533.33');
    expect(money(f.income)).toBe('9000.00');
    expect(money(f.covered)).toBe('11600.00'); // = neto + retenciones
  });

  it('el desglose que no cuadra al centavo se rechaza con el neto esperado', () => {
    expect(breakdownError(dec('9533.34'), factura)).toMatch(/9533\.33/);
    expect(breakdownError(dec('100'), { ...factura, subtotal: ZERO })).toMatch(/subtotal/);
    expect(breakdownError(dec('100'), { ...factura, vat: dec('-1') })).toMatch(/negativos/);
  });

  it('sin factura: cobro de 5 000 → ingreso 5 000 (cubre 5 000, sin IVA)', () => {
    const f = paymentFigures(dec('5000'), null);
    expect([money(f.covered), money(f.vatPayable), money(f.income)]).toEqual(['5000.00', '0.00', '5000.00']);
  });

  it('trabajo de 12 000 con un cobro de 7 000 → por cobrar 5 000; costos 1 500 → ganancia = ingresos − 1 500', () => {
    const t = jobTotals({ agreed: dec('12000'), status: 'open', payments: [{ net: dec('7000'), breakdown: null }], costs: dec('1500') });
    expect(money(t.receivable)).toBe('5000.00');
    expect(money(t.income)).toBe('7000.00');
    expect(money(t.netProfit)).toBe('5500.00');
  });

  it('con factura el por cobrar usa lo cubierto (acordado 11 600 − 11 600 = 0); cobrado o cancelado → 0', () => {
    const t = jobTotals({ agreed: dec('11600'), status: 'open', payments: [{ net: dec('9533.33'), breakdown: factura }], costs: ZERO });
    expect(money(t.receivable)).toBe('0.00');
    expect(money(t.vatPayable)).toBe('533.33');
    expect(money(jobTotals({ agreed: dec('100'), status: 'cancelled', payments: [], costs: ZERO }).receivable)).toBe('0.00');
  });

  it('cobros esperados: lo cubierto se aplica del más antiguo al más reciente', () => {
    const exp = [
      { id: 'b', dueDate: d('2027-02-15'), amount: dec('5000') },
      { id: 'a', dueDate: d('2027-01-15'), amount: dec('7000') },
    ];
    expect(allocateExpected(exp, dec('8000')).map((e) => [e.id, money(e.remaining)])).toEqual([
      ['a', '0.00'],
      ['b', '4000.00'],
    ]);
    expect(allocateExpected(exp, ZERO).map((e) => money(e.remaining))).toEqual(['7000.00', '5000.00']);
  });

  it('cents redondea los montos del cable a 2 decimales (HALF_UP)', () => {
    expect(money(cents(1066.665))).toBe('1066.67');
  });
});
