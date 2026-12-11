import { Prisma, type PrismaClient } from '@prisma/client';
import { outstandingOf } from '../loans/loan-ledger';
import { currentValuation, depositHeld, ZERO } from './property-calc';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — lecturas de inmuebles que usan otras vistas (summary, fotos del
// día 1, proyección) sin depender del módulo de inmuebles.
// ─────────────────────────────────────────────────────────────────────────

type Db = Pick<PrismaClient, 'property' | 'propertyValuation' | 'rentalContract' | 'loanScheduleRow'>;

/** Valor vigente de los inmuebles ACTIVOS y depósitos en garantía por devolver (todos los contratos). */
export async function propertyPosition(prisma: Db, userId: string): Promise<{ value: Prisma.Decimal; depositsHeld: Prisma.Decimal }> {
  const props = await prisma.property.findMany({
    where: { userId, status: 'active' },
    select: { valuations: { select: { date: true, createdAt: true, value: true } } },
  });
  let value = ZERO;
  for (const p of props) value = value.plus(currentValuation(p.valuations)?.value ?? ZERO);
  const contracts = await prisma.rentalContract.findMany({
    where: { userId, depositReceived: { not: null }, depositSettledAt: null },
    select: { depositReceived: true, depositReturned: true, depositRetained: true },
  });
  const depositsHeld = contracts.reduce((a, c) => a.plus(depositHeld(c)), ZERO);
  return { value, depositsHeld };
}

/** Saldo vigente de cada préstamo (0 si no queda fila pendiente). */
export async function loanOutstandingById(prisma: Pick<PrismaClient, 'loanScheduleRow'>, loanIds: string[]): Promise<Map<string, Prisma.Decimal>> {
  const out = new Map<string, Prisma.Decimal>(loanIds.map((id) => [id, ZERO]));
  if (!loanIds.length) return out;
  const rows = await prisma.loanScheduleRow.findMany({
    where: { loanId: { in: loanIds }, paid: false },
    orderBy: [{ loanId: 'asc' }, { number: 'asc' }],
    select: { loanId: true, balance: true, principal: true },
    distinct: ['loanId'],
  });
  for (const r of rows) out.set(r.loanId, outstandingOf([r]));
  return out;
}
