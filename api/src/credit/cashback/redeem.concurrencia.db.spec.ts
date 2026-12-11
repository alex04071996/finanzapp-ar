import { HttpException } from '@nestjs/common';
import { CycleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PeriodsService } from '../../debit/periods/periods.service';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { CyclesService } from '../cycles/cycles.service';
import { CardsService } from '../cards/cards.service';
import { CashbackService } from './cashback.service';
import { civilToday } from '../../common/timezone';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, punto 6) — dos redenciones de cashback en
// paralelo ya no pueden acreditar el mismo monto dos veces al ciclo cerrado.
// Antes del fix: `redeem()` leía `cashbackBalance`/`prevDebt` ANTES de abrir
// la `$transaction`; con dos peticiones simultáneas ambas veían el mismo
// balance y ambas se aplicaban (doble acreditación a `totalPaid`, balance
// nunca llega a 0 correctamente la segunda vez). El fix bloquea la tarjeta
// (`FOR UPDATE`) dentro de la tx, antes de releer el balance: la segunda,
// tras el candado, ve `cashbackBalance = 0` (ya redimido por la primera) y
// se rechaza con 400.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_redeemrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera en la redención de cashback (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const cashback = new CashbackService(prisma, cycles);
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

  it('dos redenciones en paralelo: solo una se acredita, nunca se duplica', async () => {
    const card = await cards.create(userId, { name: 'Tarjeta redeemrace', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    // Ciclo anterior cerrado con deuda de 400 (cerrado a mano, como el scheduler).
    const open = await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card.id, status: CycleStatus.open } });
    const closed = await prisma.creditCycle.update({
      where: { id: open.id },
      data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: new Prisma.Decimal(400) },
    });
    await prisma.creditCycle.create({
      data: { userId, cardId: card.id, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    await prisma.creditCard.update({ where: { id: card.id }, data: { cashbackBalance: new Prisma.Decimal(100) } });

    const [s1, s2] = await Promise.all([status(cashback.redeem(userId, card.id)), status(cashback.redeem(userId, card.id))]);

    // Exactamente una de las dos tuvo éxito (0) y la otra fue rechazada (400).
    expect([s1, s2].sort()).toEqual([0, 400]);

    const info = await cashback.getCashback(userId, card.id);
    expect(info.cashback_balance).toBe('0.00');
    expect(info.redemptions.length).toBe(1); // nunca dos redenciones

    const cycle = await prisma.creditCycle.findUniqueOrThrow({ where: { id: closed.id } });
    expect(cycle.totalPaid.toFixed(2)).toBe('100.00'); // UNA sola acreditación, no 200
  });
});
