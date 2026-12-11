import { DebitTxType, Prisma, SnapshotSource } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { SummaryService } from '../summary/summary.service';
import { dateOnly } from '../common/timezone';
import { SnapshotsService } from './snapshots.service';

// Job diario (Fase 3b): foto en vivo del cierre de ayer + catch-up idempotente.
const D = (s: string) => new Prisma.Decimal(s);
const day = (y: number, m: number, d: number) => dateOnly(y, m - 1, d);
const iso = (d: Date) => d.toISOString().slice(0, 10);

function setup(opts: { existingTarget?: boolean; lastDate?: Date | null }) {
  const created: { date: string; source: SnapshotSource; debt: string | null; total: string }[] = [];
  const tx = {
    dailySnapshot: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(({ data }) => {
        created.push({
          date: iso(data.date),
          source: data.source,
          debt: data.creditDebtTotal ? data.creditDebtTotal.toFixed(2) : null,
          total: data.debitTotal.toFixed(2),
        });
        return Promise.resolve({});
      }),
    },
    dailyAccountBalance: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) },
    dailySnapshot: {
      findUnique: jest.fn().mockResolvedValue(opts.existingTarget ? { id: 'x' } : null),
      findFirst: jest.fn().mockResolvedValue(opts.lastDate ? { date: opts.lastDate } : null),
    },
    debitAccount: {
      findMany: jest.fn(({ select }) =>
        Promise.resolve([
          {
            id: 'a1',
            name: 'Banco Centro',
            parentId: null,
            currentBalance: D('1000.00'),
            ...(select.createdAt ? { createdAt: new Date('2026-10-01T12:00:00Z') } : {}),
          },
        ]),
      ),
    },
    debitTransaction: {
      findMany: jest.fn().mockResolvedValue([
        { accountId: 'a1', transactionDate: day(2026, 11, 20), type: DebitTxType.expense, amount: D('100.00') },
      ]),
    },
    monthlyReconciliation: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const summary = {
    getSnapshot: jest.fn().mockResolvedValue({
      credit: { deuda_total_credito: '500.00' },
      net_position: '500.00',
    }),
  };
  const svc = new SnapshotsService(
    prisma as unknown as PrismaService,
    summary as unknown as SummaryService,
  );
  return { svc, created, summary };
}

// 22-nov 00:01 civil (06:01 UTC) → objetivo = cierre del 21-nov.
const AT_0001 = new Date('2026-11-22T06:01:00Z');
const AT_NOON = new Date('2026-11-22T18:00:00Z');

describe('SnapshotsService.captureDailySnapshots', () => {
  it('en la ventana de 00:01: foto EN VIVO de ayer (auto) con deuda/neta del summary', async () => {
    const { svc, created, summary } = setup({ lastDate: day(2026, 11, 20) });
    const res = await svc.captureDailySnapshots(AT_0001);
    expect(res).toEqual({ auto: 1, late: 0, skipped: 0 });
    expect(created).toEqual([{ date: '2026-11-21', source: 'auto', debt: '500.00', total: '1000.00' }]);
    expect(summary.getSnapshot).toHaveBeenCalled();
  });

  it('catch-up: rellena los días faltantes reconstruidos (late, sin deuda) y luego ayer en vivo', async () => {
    const { svc, created } = setup({ lastDate: day(2026, 11, 17) });
    const res = await svc.captureDailySnapshots(AT_0001);
    expect(res).toEqual({ auto: 1, late: 3, skipped: 0 });
    expect(created.map((c) => [c.date, c.source, c.debt, c.total])).toEqual([
      ['2026-11-18', 'late', null, '1100.00'], // antes del gasto de 100 del día 20
      ['2026-11-19', 'late', null, '1100.00'],
      ['2026-11-20', 'late', null, '1000.00'],
      ['2026-11-21', 'auto', '500.00', '1000.00'],
    ]);
  });

  it('fuera de la ventana (job tardío / trigger): ayer también se reconstruye (late)', async () => {
    const { svc, created, summary } = setup({ lastDate: day(2026, 11, 20) });
    const res = await svc.captureDailySnapshots(AT_NOON);
    expect(res).toEqual({ auto: 0, late: 1, skipped: 0 });
    expect(created[0]).toMatchObject({ date: '2026-11-21', source: 'late', debt: null });
    expect(summary.getSnapshot).not.toHaveBeenCalled();
  });

  it('idempotente: si la foto de ayer ya existe, no escribe nada', async () => {
    const { svc, created } = setup({ existingTarget: true });
    await expect(svc.captureDailySnapshots(AT_0001)).resolves.toEqual({ auto: 0, late: 0, skipped: 1 });
    expect(created).toHaveLength(0);
  });

  it('sin fotos previas (backfill nunca corrido): solo la de ayer, sin reconstruir historia', async () => {
    const { svc, created } = setup({ lastDate: null });
    await svc.captureDailySnapshots(AT_0001);
    expect(created.map((c) => c.date)).toEqual(['2026-11-21']);
  });
});
