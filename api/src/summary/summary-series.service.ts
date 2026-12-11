import { Injectable } from '@nestjs/common';
import { DebitTxType, Prisma } from '@prisma/client';
import type { SeriesRange, SummarySeriesResponse } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { civilToday } from '../common/timezone';
import { SummaryService } from './summary.service';
import { buildSeries, iso, seriesWindow } from './series';

// GET /api/summary/series (Fase 3b): carga snapshots diarios + saldos por cuenta
// de la ventana, el estado en vivo de hoy y los gastos por día; el cálculo lo
// hace el constructor puro buildSeries (series.ts).
@Injectable()
export class SummarySeriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly summary: SummaryService,
  ) {}

  async getSeries(userId: string, range: SeriesRange): Promise<SummarySeriesResponse> {
    const today = civilToday(new Date());
    const { from } = seriesWindow(range, today);

    const [snapshots, accountRows, currentAccounts, expenses, live] = await Promise.all([
      this.prisma.dailySnapshot.findMany({
        where: { userId, date: { gte: from, lt: today } },
        select: { date: true, debitTotal: true, creditDebtTotal: true, netPosition: true, source: true },
      }),
      this.prisma.dailyAccountBalance.findMany({
        where: { userId, date: { gte: from, lt: today } },
        select: { accountId: true, accountName: true, parentAccountId: true, date: true, balance: true },
      }),
      this.prisma.debitAccount.findMany({
        where: { userId },
        select: { id: true, name: true, parentId: true, currentBalance: true, archivedAt: true },
      }),
      this.prisma.debitTransaction.groupBy({
        by: ['transactionDate'],
        where: { userId, type: DebitTxType.expense, transactionDate: { gte: from, lte: today } },
        _sum: { amount: true },
      }),
      this.summary.getSnapshot(userId),
    ]);

    return buildSeries({
      range,
      today,
      snapshots,
      accountRows,
      currentAccounts,
      live: {
        creditDebt: new Prisma.Decimal(live.credit.deuda_total_credito),
        netPosition: new Prisma.Decimal(live.net_position),
      },
      expensesByDay: new Map(
        expenses.map((e) => [iso(e.transactionDate), e._sum.amount ?? new Prisma.Decimal(0)]),
      ),
    });
  }
}
