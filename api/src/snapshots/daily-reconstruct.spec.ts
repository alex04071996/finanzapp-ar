import { DebitTxType, Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { civilDayStartInstant, dayRange, reconstructDailyCloses } from './daily-reconstruct';
import { isLiveCaptureWindow } from './snapshots.service';

const D = (s: string) => new Prisma.Decimal(s);
const day = (y: number, m: number, d: number) => dateOnly(y, m - 1, d);

// Cuenta con saldo actual 1000 creada el 1-oct. Movimientos:
//   5-oct depósito +200 · 10-oct gasto −50 · 10-oct traspaso salida −100 · 12-oct interés +3
// ⇒ cierres esperados: 4-oct = 947, 5-oct = 1147, 10-oct = 997, 12-oct = 1000.
const account = {
  id: 'a1',
  name: 'Banco Centro',
  parentId: null,
  currentBalance: D('1000.00'),
  createdDay: day(2026, 10, 1),
};
const movements = [
  { accountId: 'a1', date: day(2026, 10, 5), type: DebitTxType.deposit, amount: D('200.00') },
  { accountId: 'a1', date: day(2026, 10, 10), type: DebitTxType.expense, amount: D('50.00') },
  { accountId: 'a1', date: day(2026, 10, 10), type: DebitTxType.transfer_out, amount: D('100.00') },
  { accountId: 'a1', date: day(2026, 10, 12), type: DebitTxType.interest, amount: D('3.00') },
];

function closeOf(days: Date[], diffs = [] as { accountId: string; createdAt: Date; difference: Prisma.Decimal }[]) {
  return reconstructDailyCloses([account], movements, diffs, days).map((c) => c.total.toFixed(2));
}

describe('reconstrucción del cierre diario (Fase 3b)', () => {
  it('cierre(D) = actual − Σ movimientos firmados con fecha > D', () => {
    expect(closeOf([day(2026, 10, 4), day(2026, 10, 5), day(2026, 10, 10), day(2026, 10, 12)])).toEqual([
      '947.00',
      '1147.00',
      '997.00',
      '1000.00',
    ]);
  });

  it('el interés del día D pertenece a D (posteado a las 00:05), no al cierre de D−1', () => {
    // 11-oct cierra sin el interés del 12 (−3 respecto a hoy).
    expect(closeOf([day(2026, 10, 11)])).toEqual(['997.00']);
  });

  it('la diferencia de conciliación creada desde el inicio civil de D+1 se resta del cierre de D', () => {
    // Conciliación creada el 6-oct a las 00:00 UTC-6 (= 06:00 UTC) con +40:
    // afecta a los cierres hasta el 5-oct (inclusive), no al del 6-oct.
    const diff = [{ accountId: 'a1', createdAt: civilDayStartInstant(day(2026, 10, 6)), difference: D('40.00') }];
    expect(closeOf([day(2026, 10, 5), day(2026, 10, 6)], diff)).toEqual(['1107.00', '1147.00']);
    // Un instante antes (5-oct 23:59:59 civil) ya cuenta para el 5-oct… solo el 4-oct la resta.
    const before = [{ accountId: 'a1', createdAt: new Date(civilDayStartInstant(day(2026, 10, 6)).getTime() - 1000), difference: D('40.00') }];
    expect(closeOf([day(2026, 10, 4), day(2026, 10, 5)], before)).toEqual(['907.00', '1147.00']);
  });

  it('una cuenta no tiene cierre antes de su fecha de creación', () => {
    const [c] = reconstructDailyCloses([account], movements, [], [day(2026, 9, 30)]);
    expect(c!.accounts).toHaveLength(0);
    expect(c!.total.toFixed(2)).toBe('0.00');
  });

  it('suma todas las cuentas (principal + sub-apartado) y conserva el padre', () => {
    const sub = { id: 's1', name: 'Banco Centro (excedente)', parentId: 'a1', currentBalance: D('50.00'), createdDay: day(2026, 10, 1) };
    const [c] = reconstructDailyCloses([account, sub], movements, [], [day(2026, 10, 12)]);
    expect(c!.total.toFixed(2)).toBe('1050.00');
    expect(c!.accounts.find((a) => a.accountId === 's1')?.parentId).toBe('a1');
  });

  it('dayRange es inclusivo y consecutivo', () => {
    expect(dayRange(day(2026, 10, 30), day(2026, 11, 2)).map((d) => d.toISOString().slice(0, 10))).toEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
  });
});

describe('ventana de captura EN VIVO del job diario', () => {
  // 00:01 en UTC-6 = 06:01 UTC.
  it('00:01–00:04 civil → en vivo; desde 00:05 → se reconstruye', () => {
    expect(isLiveCaptureWindow(new Date('2026-11-22T06:01:00Z'))).toBe(true);
    expect(isLiveCaptureWindow(new Date('2026-11-22T06:04:59Z'))).toBe(true);
    expect(isLiveCaptureWindow(new Date('2026-11-22T06:05:00Z'))).toBe(false);
    expect(isLiveCaptureWindow(new Date('2026-11-22T18:00:00Z'))).toBe(false);
  });
});
