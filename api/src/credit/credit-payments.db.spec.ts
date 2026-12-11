import { AccountType, CycleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from './cycles/cycles.service';
import { CardsService } from './cards/cards.service';
import { TransactionsService as CreditTransactionsService } from './transactions/transactions.service';
import { CreditOverviewService } from './overview/credit-overview.service';
import { MovementsService } from '../movements/movements.service';
import { civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-2 — pagos de tarjeta LIGADOS (debit_transactions.credit_card_id),
// contra la BD de DESARROLLO con un usuario desechable `zz_pay_*`:
//  - el pago (incluso dividido entre ciclos y con PF1 sub + principal) liga
//    todas sus filas a la tarjeta;
//  - el feed: card_id = compras + pagos de la tarjeta; cycle_id = compras del
//    ciclo + pagos de la tarjeta dentro del periodo; paid_card en el pago;
//  - overview coherente con /cycles/current;
//  - borrar el usuario sigue en cascada con la FK nueva (NO ACTION).
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_pay_';

(RUN ? describe : describe.skip)('pagos de tarjeta ligados (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const overview = new CreditOverviewService(prisma, cycles);
  const movements = new MovementsService(prisma);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('pago dividido entre ciclos, con PF1 (sub + principal): ligado, en el feed por tarjeta y por ciclo, y overview coherente', async () => {
    const today = dateStr(civilToday(new Date()));
    // Cuenta con tope: 900 + depósito 300 → principal 1000 + sub 200 (el pago drenará ambos).
    const acc = await accounts.create(userId, {
      name: 'Pagadora', type: AccountType.investment, initial_balance: 900,
      investment_config: { annual_rate: 10, payment_frequency: 'daily', weekdays_only: false, cap_amount: 1000 },
    });
    await accounts.applyDeposit(userId, acc.id, new Prisma.Decimal(300), 'fondeo', civilToday(new Date()));
    const card = await cards.create(userId, { name: 'Tarjeta pago', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    // Ciclo anterior con deuda: compra en el ciclo abierto y se cierra a mano (como el scheduler).
    await creditTx.create(userId, { card_id: card.id, transaction_date: today, amount: 400, description: 'compra vieja', is_installment: false, has_cashback: false });
    const first = await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card.id, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: first.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 400 } });
    const open = await prisma.creditCycle.create({
      data: { userId, cardId: card.id, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    await creditTx.create(userId, { card_id: card.id, transaction_date: today, amount: 300, description: 'compra nueva', is_installment: false, has_cashback: false });

    const res = await cycles.registerPayment(userId, card.id, { amount_paid: 650, debit_account_id: acc.id });
    expect(res.payment_type).toBe('split');
    expect(res.applied_to_previous).toBe('400.00');
    expect(res.applied_to_current).toBe('250.00');

    // Todas las filas del pago (sub + principal) ligadas a la tarjeta.
    const rows = await prisma.debitTransaction.findMany({ where: { userId, type: 'credit_payment' } });
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.creditCardId === card.id && r.operationId === rows[0]!.operationId)).toBe(true);

    // Feed por tarjeta: 2 compras + 1 pago (una operación, monto total, tarjeta pagada).
    const byCard = (await movements.list(userId, { card_id: card.id, limit: 100 })).items;
    expect(byCard.map((m) => m.kind).sort()).toEqual(['card_payment', 'expense', 'expense']);
    const pay = byCard.find((m) => m.kind === 'card_payment')!;
    expect(pay.amount).toBe('650.00');
    expect(pay.paid_card).toEqual({ id: card.id, name: 'Tarjeta pago' });
    expect(pay.legs.length).toBe(2);

    // Feed por ciclo: compras del ciclo (cycle_id) + pagos ligados dentro del periodo.
    const byOpen = (await movements.list(userId, { cycle_id: open.id, limit: 100 })).items;
    expect(byOpen.map((m) => m.description).sort()).toEqual(['Pago tarjeta: Tarjeta pago', 'compra nueva']);
    const byFirst = (await movements.list(userId, { cycle_id: first.id, limit: 100 })).items;
    expect(byFirst.map((m) => m.description)).toContain('compra vieja');

    // Overview ≡ /cycles/current.
    const o = (await overview.overview(userId)).items.find((i) => i.id === card.id)!;
    const cur = await cards.getCurrentCycle(userId, card.id);
    expect([o.deuda_a_pagar, o.deuda_ciclo_actual, o.deuda_total]).toEqual([cur.deuda_ciclo_anterior, cur.deuda_ciclo_actual, cur.deuda_total]);
    expect(o.deuda_total).toBe('50.00');
    expect(o.can_archive).toBe(false);
  });

  it('borrar el usuario sigue en cascada con la FK nueva (NO ACTION hacia la tarjeta)', async () => {
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.debitTransaction.count({ where: { userId } })).toBe(0);
    expect(await prisma.creditCard.count({ where: { userId } })).toBe(0);
    userId = '';
  });
});
