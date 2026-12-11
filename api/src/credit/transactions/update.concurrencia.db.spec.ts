import { HttpException } from '@nestjs/common';
import { Prisma, CycleStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TransactionsService } from './transactions.service';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, punto 9) — doble-envío del mismo PUT (editar la
// MISMA compra dos veces en paralelo, cambiando su cashback) ya no puede
// aplicar el delta de cashback dos veces. Antes del fix: el `cashbackAmount`
// previo se leía FUERA de la `$transaction`; con dos envíos simultáneos del
// mismo PUT, ambos calculaban su delta contra el mismo valor previo
// (caso extremo). El fix bloquea la compra y relee su `cashbackAmount`
// DENTRO de la tx: el segundo, tras el candado, calcula su delta contra lo
// que dejó el primero.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_updcashrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera al editar (doble-PUT) una compra con cashback (BD de dev)', () => {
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

  it('doble-PUT en paralelo sobre la MISMA compra: el delta de cashback se aplica una sola vez', async () => {
    const card = await prisma.creditCard.create({
      data: { userId, name: 'Tarjeta updcashrace', cutOffDay: 10, paymentDueDay: 30, reminderDaysBefore: 2 },
    });
    const cycle = await prisma.creditCycle.create({
      data: { userId, cardId: card.id, startDate: new Date(), endDate: new Date(), paymentDue: new Date(), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    const t = await prisma.creditTransaction.create({
      data: {
        userId, cardId: card.id, cycleId: cycle.id, amount: 100, description: 'compra', transactionDate: new Date(),
        isInstallment: false, hasCashback: true, cashbackPercentage: 5, cashbackAmount: new Prisma.Decimal(5),
      },
    });
    await prisma.creditCard.update({ where: { id: card.id }, data: { cashbackBalance: 5 } });

    const dto: UpdateTransactionDto = { amount: 100, has_cashback: true, cashback_percentage: 20 }; // 100 * 20% = 20 (delta +15 sobre el previo de 5)

    const [s1, s2] = await Promise.all([
      status(creditTx.update(userId, t.id, dto)),
      status(creditTx.update(userId, t.id, dto)),
    ]);

    expect([s1, s2]).toEqual([0, 0]); // ambos PUT son válidos individualmente (idempotentes en su resultado final)

    const after = await prisma.creditCard.findUniqueOrThrow({ where: { id: card.id } });
    // 5 (previo) + UN solo delta de +15 = 20 — nunca 5 + 15 + 15 = 35.
    expect(after.cashbackBalance.toFixed(2)).toBe('20.00');
  });
});
