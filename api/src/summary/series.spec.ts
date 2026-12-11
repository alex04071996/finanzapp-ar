import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { buildSeries, seriesWindow, type SeriesInput } from './series';

const D = (s: string) => new Prisma.Decimal(s);
const day = (y: number, m: number, d: number) => dateOnly(y, m - 1, d);
const TODAY = day(2026, 11, 21);

function input(over: Partial<SeriesInput> = {}): SeriesInput {
  return {
    range: '1m',
    today: TODAY,
    snapshots: [
      { date: day(2026, 11, 19), debitTotal: D('900.00'), creditDebtTotal: null, netPosition: null, source: 'reconstructed' },
      { date: day(2026, 11, 20), debitTotal: D('950.00'), creditDebtTotal: D('300.00'), netPosition: D('650.00'), source: 'auto' },
    ],
    accountRows: [
      { accountId: 'mp', accountName: 'Banco Norte', parentAccountId: null, date: day(2026, 11, 20), balance: D('900.00') },
      { accountId: 'sub', accountName: 'MP excedente', parentAccountId: 'mp', date: day(2026, 11, 20), balance: D('50.00') },
      { accountId: 'gone', accountName: 'Banco Este', parentAccountId: null, date: day(2026, 11, 19), balance: D('10.00') },
    ],
    currentAccounts: [{ id: 'mp', name: 'Banco Norte', parentId: null, currentBalance: D('1000.00') }],
    live: { creditDebt: D('250.00'), netPosition: D('750.00') },
    expensesByDay: new Map([['2026-11-20', D('42.50')]]),
    ...over,
  };
}

describe('series diarias del dashboard (Fase 3b)', () => {
  it('ventanas alineadas a meses calendario (Mes = mes completo)', () => {
    const w = (r: '1m' | '3m' | '6m' | '1y') => {
      const { from, to } = seriesWindow(r, TODAY);
      return [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)];
    };
    expect(w('1m')).toEqual(['2026-11-01', '2026-11-30']);
    expect(w('3m')).toEqual(['2026-09-01', '2026-11-30']);
    expect(w('6m')).toEqual(['2026-06-01', '2026-11-30']);
    expect(w('1y')).toEqual(['2025-12-01', '2026-11-30']);
  });

  it('huecos null explícitos (sin interpolar); hoy en vivo; futuro null', () => {
    const s = buildSeries(input());
    const at = (d: string) => s.dates.indexOf(d);
    expect(s.dates).toHaveLength(30);
    expect(s.totals.debit[at('2026-11-18')]).toBeNull(); // sin foto → hueco
    expect(s.totals.debit[at('2026-11-19')]).toBe('900.00');
    expect(s.totals.credit_debt[at('2026-11-19')]).toBeNull(); // reconstruido: sin deuda
    expect(s.totals.credit_debt[at('2026-11-20')]).toBe('300.00');
    expect(s.sources[at('2026-11-21')]).toBe('live');
    expect(s.totals.debit[at('2026-11-21')]).toBe('1000.00');
    expect(s.totals.net_position[at('2026-11-21')]).toBe('750.00');
    expect(s.totals.debit[at('2026-11-22')]).toBeNull();
    expect(s.sources[at('2026-11-22')]).toBeNull();
  });

  it('sub-apartados sumados a su principal; cuenta borrada conservada con su nombre', () => {
    const s = buildSeries(input());
    const at = s.dates.indexOf('2026-11-20');
    const mp = s.accounts.find((a) => a.account_id === 'mp')!;
    expect(mp.values[at]).toBe('950.00'); // 900 + 50 del sub
    expect(mp.deleted).toBe(false);
    const gone = s.accounts.find((a) => a.account_id === 'gone')!;
    expect(gone).toMatchObject({ name: 'Banco Este', deleted: true });
    expect(gone.values[s.dates.indexOf('2026-11-21')]).toBeNull(); // hoy ya no existe
    // Leyenda ordenada por el último valor disponible (desc).
    expect(s.accounts.map((a) => a.account_id)).toEqual(['mp', 'gone']);
  });

  it('gastos por día: 0.00 en días pasados sin gasto, null en el futuro', () => {
    const s = buildSeries(input());
    expect(s.totals.debit_expenses[s.dates.indexOf('2026-11-20')]).toBe('42.50');
    expect(s.totals.debit_expenses[s.dates.indexOf('2026-11-10')]).toBe('0.00');
    expect(s.totals.debit_expenses[s.dates.indexOf('2026-11-25')]).toBeNull();
  });
});
