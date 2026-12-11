import { DebitTxType, Prisma } from '@prisma/client';
import { dateOnly } from '../../common/timezone';
import { computeStatement, pointFromPhoto, type PointBalance } from './statement';

const D = (s: string | number) => new Prisma.Decimal(s);
const day = dateOnly(2026, 10, 1);
const pt = (reported: string, history = reported, source: PointBalance['source'] = 'auto'): PointBalance => ({
  date: day,
  reported: D(reported),
  history: D(history),
  source,
});
const mv = (type: DebitTxType, amount: string) => ({ type, amount: D(amount) });

describe('estado de cuenta de débito — cuadre (Fase 3c-3)', () => {
  const movements = [
    mv(DebitTxType.deposit, '300.00'),
    mv(DebitTxType.interest, '1.25'),
    mv(DebitTxType.expense, '120.50'),
    mv(DebitTxType.transfer_out, '100.00'),
    mv(DebitTxType.transfer_in, '50.00'),
    mv(DebitTxType.credit_payment, '80.75'),
  ];

  it('cuadra: inicial + entradas − salidas = final, sin diferencias', () => {
    const r = computeStatement(pt('1000.00'), pt('1050.00'), movements, []);
    expect(r.inflows.toFixed(2)).toBe('351.25');
    expect(r.outflows.toFixed(2)).toBe('301.25');
    expect(r.calculated.toFixed(2)).toBe('1050.00');
    expect(r.difference.isZero()).toBe(true);
    expect(r.unexplained.isZero()).toBe(true);
    expect(r.byType.credit_payment.toFixed(2)).toBe('80.75');
    // Saldo corrido tras cada movimiento, en el orden dado.
    expect(r.running.map((b) => b.toFixed(2))).toEqual(['1300.00', '1301.25', '1180.75', '1080.75', '1130.75', '1050.00']);
  });

  it('diferencia del corte: se explica por la conciliación, sin explicar = 0', () => {
    const r = computeStatement(pt('1000.00'), pt('1037.40'), movements, [D('-12.60')]);
    expect(r.difference.toFixed(2)).toBe('-12.60');
    expect(r.reconciliations.toFixed(2)).toBe('-12.60');
    expect(r.unexplained.isZero()).toBe(true);
  });

  it('movimiento registrado con fecha anterior DESPUÉS de la foto inicial: se explica como cambio posterior', () => {
    // La foto inicial dice 1000, pero el historial actual dice 1040 (depósito de 40 registrado tarde).
    const r = computeStatement(pt('1000.00', '1040.00'), pt('1090.00', '1090.00', 'live'), movements, []);
    expect(r.difference.toFixed(2)).toBe('40.00');
    expect(r.afterPhoto.toFixed(2)).toBe('40.00');
    expect(r.unexplained.isZero()).toBe(true);
  });

  it('cambio posterior a la foto FINAL (gasto de 20 borrado después de tomarla)', () => {
    // La foto final (1050) aún lo incluye; el historial actual (1070) y los movimientos de hoy ya no
    // (los movimientos actuales del periodo suman 20 más: 1000 + 70 = 1070).
    const now = movements.concat(mv(DebitTxType.deposit, '20.00'));
    const r = computeStatement(pt('1000.00'), pt('1050.00', '1070.00'), now, []);
    expect(r.difference.toFixed(2)).toBe('-20.00');
    expect(r.afterPhoto.toFixed(2)).toBe('-20.00');
    expect(r.unexplained.isZero()).toBe(true);
  });

  it('descuadre real: se reporta como diferencia sin explicar (no se oculta)', () => {
    const r = computeStatement(pt('1000.00'), pt('1060.00'), movements, [D('5.00')]);
    expect(r.difference.toFixed(2)).toBe('10.00');
    expect(r.unexplained.toFixed(2)).toBe('5.00');
  });

  it('cuenta creada dentro del periodo: inicial 0 y el saldo inicial es un depósito más', () => {
    const opening = pointFromPhoto(day, 'auto', [], D(0), false);
    expect(opening.source).toBe('not_created');
    expect(opening.reported.isZero()).toBe(true);
    const r = computeStatement(opening, pt('500.00', '500.00', 'live'), [mv(DebitTxType.deposit, '500.00')], []);
    expect(r.unexplained.isZero()).toBe(true);
  });

  describe('saldo de un día desde la foto', () => {
    it('suma principal + excedente de la foto y conserva su fuente (reconstruida)', () => {
      const p = pointFromPhoto(day, 'reconstructed', [D('900.00'), D('150.00')], D('1050.00'), true);
      expect(p.reported.toFixed(2)).toBe('1050.00');
      expect(p.source).toBe('reconstructed');
    });
    it('foto tardía (late) con historial distinto: se usa la foto y se conserva el historial', () => {
      const p = pointFromPhoto(day, 'late', [D('100.00')], D('130.00'), true);
      expect(p.reported.toFixed(2)).toBe('100.00');
      expect(p.history.toFixed(2)).toBe('130.00');
      expect(p.source).toBe('late');
    });
    it('sin foto ese día: se usa el historial actual', () => {
      const p = pointFromPhoto(day, null, [], D('77.00'), true);
      expect(p).toMatchObject({ source: 'history' });
      expect(p.reported.toFixed(2)).toBe('77.00');
    });
  });
});
