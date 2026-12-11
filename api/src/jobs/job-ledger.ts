import { IncomeCategory, Prisma, type PrismaClient } from '@prisma/client';
import { ZERO, allocateExpected, breakdownOf, jobTotals, ymOf } from './job-calc';

// Fase 11-1 — lecturas de trabajos para el Resumen (patrimonio total) y la proyección.

/** Por cobrar de los trabajos abiertos (indicador del Resumen y del patrimonio total). */
export async function jobsReceivable(prisma: Pick<PrismaClient, 'job'>, userId: string): Promise<{ receivable: Prisma.Decimal; openCount: number }> {
  const rows = await prisma.job.findMany({
    where: { userId, status: 'open' },
    select: { agreedAmount: true, payments: { select: { netAmount: true, subtotal: true, vat: true, isrWithheld: true, vatWithheld: true } } },
  });
  let receivable = ZERO;
  for (const r of rows) {
    const t = jobTotals({ agreed: r.agreedAmount, status: 'open', payments: r.payments.map((p) => ({ net: p.netAmount, breakdown: breakdownOf(p) })), costs: ZERO });
    receivable = receivable.plus(t.receivable);
  }
  return { receivable, openCount: rows.length };
}

/**
 * Proyección: pendiente de los cobros esperados de los trabajos abiertos, por mes y fuente.
 * Los vencidos (antes de hoy) NO se proyectan (decisión de la fase).
 */
export async function expectedCollectionsByMonth(
  prisma: Pick<PrismaClient, 'job'>,
  userId: string,
  today: Date,
): Promise<Map<string, Map<IncomeCategory, Prisma.Decimal>>> {
  const jobs = await prisma.job.findMany({
    where: { userId, status: 'open' },
    select: {
      agreedAmount: true,
      incomeCategory: true,
      expectedPayments: { select: { id: true, dueDate: true, amount: true, createdAt: true } },
      payments: { select: { netAmount: true, subtotal: true, vat: true, isrWithheld: true, vatWithheld: true } },
    },
  });
  const out = new Map<string, Map<IncomeCategory, Prisma.Decimal>>();
  for (const j of jobs) {
    const covered = jobTotals({ agreed: j.agreedAmount, status: 'open', payments: j.payments.map((p) => ({ net: p.netAmount, breakdown: breakdownOf(p) })), costs: ZERO }).covered;
    for (const e of allocateExpected(j.expectedPayments, covered)) {
      if (!e.remaining.gt(0) || e.dueDate.getTime() < today.getTime()) continue;
      const m = ymOf(e.dueDate);
      const byCat = out.get(m) ?? new Map<IncomeCategory, Prisma.Decimal>();
      byCat.set(j.incomeCategory, (byCat.get(j.incomeCategory) ?? ZERO).plus(e.remaining));
      out.set(m, byCat);
    }
  }
  return out;
}
