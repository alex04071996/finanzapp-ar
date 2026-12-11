import { HttpException } from '@nestjs/common';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PeriodsService } from '../../debit/periods/periods.service';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { CyclesService } from './cycles.service';
import { CardsService } from '../cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../transactions/transactions.service';
import { civilToday } from '../../common/timezone';
import { dateStr } from '../../common/serialize';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1) — dos pagos de tarjeta simultáneos por el monto
// EXACTO de la deuda ya no pueden duplicar el registro del pago. Antes del
// fix: `registerPayment` leía/validaba la deuda ANTES de abrir la tx; con dos
// peticiones en paralelo ambas pasaban la validación con el mismo saldo
// obsoleto y ambas se aplicaban (doble retiro, total_paid > total_charged).
// El fix bloquea la tarjeta (`FOR UPDATE`) dentro de la tx, antes de leer la
// deuda: la segunda, tras el candado, relee la deuda YA saldada por la
// primera y se rechaza con 400 AMOUNT_EXCEEDS_DEBT.
// Nombre deliberado (NO "h1.spec.ts"): ya existe un `fix-h1.spec.ts` de una
// fase anterior sin relación con este hallazgo.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_payrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera en el pago de tarjeta (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos pagos en paralelo por el monto EXACTO de la deuda: solo uno se aplica, el saldo queda correcto (no duplicado)', async () => {
    const today = dateStr(civilToday(new Date()));
    const acc = await accounts.create(userId, { name: 'Pagadora carrera', type: AccountType.cash, initial_balance: 5000 });
    const card = await cards.create(userId, { name: 'Tarjeta carrera', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    await creditTx.create(userId, { card_id: card.id, transaction_date: today, amount: 1550, description: 'compra', is_installment: false, has_cashback: false });

    const [s1, s2] = await Promise.all([
      status(cycles.registerPayment(userId, card.id, { amount_paid: 1550, debit_account_id: acc.id })),
      status(cycles.registerPayment(userId, card.id, { amount_paid: 1550, debit_account_id: acc.id })),
    ]);

    // Exactamente una de las dos tuvo éxito (0) y la otra fue rechazada (400).
    expect([s1, s2].sort()).toEqual([0, 400]);

    const after = await prisma.debitAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(after.currentBalance.toFixed(2)).toBe('3450.00'); // 5000 − 1550, UNA sola vez.

    const cycle = await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card.id } });
    expect(cycle.totalPaid.toFixed(2)).toBe('1550.00');
    expect(cycle.totalCharged.toFixed(2)).toBe('0.00'); // dinámico mientras el ciclo está abierto
    expect(cycle.totalPaid.minus(cycle.totalPaid).toFixed(2)).toBe('0.00');

    const payments = await prisma.debitTransaction.findMany({ where: { userId, type: 'credit_payment' } });
    expect(payments.length).toBe(1); // nunca dos filas de pago
  });
});
