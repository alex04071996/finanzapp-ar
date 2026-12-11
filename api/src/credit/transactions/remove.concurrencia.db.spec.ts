import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TransactionsService } from './transactions.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, punto 8) — borrar dos compras con cashback DE LA
// MISMA tarjeta en paralelo ya no pueden pisarse al descontar el cashback
// acumulado. Antes del fix: `remove()` leía `cashbackBalance` dentro de la
// tx pero sin `FOR UPDATE`; dos borrados simultáneos podían leer el mismo
// balance base y restar cada uno desde ahí (lost update: solo se descuenta
// UNO de los dos montos en vez de ambos). El fix bloquea la tarjeta antes de
// leer el balance: el segundo borrado, tras el candado, resta desde el valor
// YA actualizado por el primero.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_rmcashrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera al borrar compras con cashback (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const creditTx = new TransactionsService(prisma);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos borrados en paralelo de compras distintas con cashback: se descuentan los DOS montos, no solo uno', async () => {
    const card = await prisma.creditCard.create({
      data: { userId, name: 'Tarjeta rmcashrace', cutOffDay: 10, paymentDueDay: 30, reminderDaysBefore: 2 },
    });
    const cycle = await prisma.creditCycle.create({
      data: { userId, cardId: card.id, startDate: new Date(), endDate: new Date(), paymentDue: new Date(), totalCharged: 0, totalPaid: 0, status: 'open' },
    });
    const makeTx = (cashbackAmount: number) => prisma.creditTransaction.create({
      data: {
        userId, cardId: card.id, cycleId: cycle.id, amount: 100, description: 'compra', transactionDate: new Date(),
        isInstallment: false, hasCashback: true, cashbackPercentage: 5, cashbackAmount: new Prisma.Decimal(cashbackAmount),
      },
    });
    const t1 = await makeTx(10);
    const t2 = await makeTx(15);
    await prisma.creditCard.update({ where: { id: card.id }, data: { cashbackBalance: 25 } }); // 10 + 15 acumulados

    const [s1, s2] = await Promise.all([
      status(creditTx.remove(userId, t1.id)),
      status(creditTx.remove(userId, t2.id)),
    ]);

    expect([s1, s2]).toEqual([0, 0]); // ambos borrados son independientes, ninguno se rechaza

    const after = await prisma.creditCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(after.cashbackBalance.toFixed(2)).toBe('0.00'); // 25 − 10 − 15, los DOS descuentos aplicados
  });
});
