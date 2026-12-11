import type { PrismaClient } from '@prisma/client';
import { dateOnly, toCivilDate } from '../common/timezone';
import type { ReconAccount, ReconDifference, ReconMovement } from './daily-reconstruct';

export interface ReconInputs {
  accounts: ReconAccount[];
  movements: ReconMovement[];
  differences: ReconDifference[];
  firstMovementDay: Date | null;
}

// Carga lo necesario para reconstruir cierres diarios de un usuario. Lo usan el
// catch-up del job (SnapshotsService) y el backfill (script) — PrismaService
// extiende PrismaClient, así que sirve para ambos.
export async function loadReconInputs(prisma: PrismaClient, userId: string): Promise<ReconInputs> {
  const [accounts, movements, differences] = await Promise.all([
    prisma.debitAccount.findMany({
      where: { userId },
      select: { id: true, name: true, parentId: true, currentBalance: true, createdAt: true },
    }),
    prisma.debitTransaction.findMany({
      where: { userId },
      select: { accountId: true, transactionDate: true, type: true, amount: true },
    }),
    prisma.monthlyReconciliation.findMany({
      where: { account: { userId } },
      select: { accountId: true, createdAt: true, difference: true },
    }),
  ]);

  let firstMovementDay: Date | null = null;
  for (const m of movements) {
    if (!firstMovementDay || m.transactionDate < firstMovementDay) firstMovementDay = m.transactionDate;
  }

  return {
    accounts: accounts.map((a) => {
      const c = toCivilDate(a.createdAt);
      return {
        id: a.id,
        name: a.name,
        parentId: a.parentId,
        currentBalance: a.currentBalance,
        createdDay: dateOnly(c.year, c.month, c.day),
      };
    }),
    movements: movements.map((m) => ({
      accountId: m.accountId,
      date: m.transactionDate,
      type: m.type,
      amount: m.amount,
    })),
    differences: differences.map((d) => ({
      accountId: d.accountId,
      createdAt: d.createdAt,
      difference: d.difference,
    })),
    firstMovementDay,
  };
}
