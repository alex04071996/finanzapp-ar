import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, CycleStatus, PeriodStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { MovementsService } from './movements.service';
import { MovementReversalService } from './movement-reversal.service';
import { StatsService } from '../stats/stats.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { LOCK_REV_CLOSED_CYCLE, LOCK_REV_CLOSED_PERIOD, LOCK_REV_LEGACY_PAYMENT } from './feed-sql';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — anular un pago de tarjeta o un traspaso registrado por error, contra la BD de
// DESARROLLO con un usuario desechable `zz_reversal_*`. Casos del plan: pago de 3 000 en el
// ciclo abierto → la deuda y el débito regresan a su valor previo; uno de un ciclo cerrado →
// rechazo con mensaje; anular dos veces → rechazo; traspaso (con sub-apartado) y corte cerrado.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_reversal_';

class FakeRes {
  statusCode = 201;
  headers: Record<string, string> = {};
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
}

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string; message?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const r = e.getResponse() as { code?: string; message?: string };
    return { status: e.getStatus(), code: r.code, message: r.message };
  }
  return { status: 0 };
}

(RUN ? describe : describe.skip)('Fase 12-1 — anulaciones (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const movements = new MovementsService(prisma);
  const reversals = new MovementReversalService(prisma, accounts, cycles);
  const stats = new StatsService(prisma);
  const idem = new IdempotencyService(prisma);
  const today = dateStr(civilToday(new Date()));
  let userId = '';
  let cardId = '';
  let payAcc = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const subOf = async (id: string) => prisma.debitAccount.findFirst({ where: { parentId: id, isSubAccount: true } });
  const feedItem = async (operationId: string) =>
    (await movements.list(userId, { limit: 100 } as never)).items.find((m) => m.operation_id === operationId)!;
  const lastPaymentOp = async () =>
    (await prisma.debitTransaction.findFirstOrThrow({ where: { userId, type: 'credit_payment' }, orderBy: { createdAt: 'desc' } })).operationId!;

  async function cleanup(id: string) {
    await prisma.user.delete({ where: { id } }); // Fase 12-1: el borrado del usuario arrastra todo
  }

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    payAcc = (await accounts.create(userId, { name: 'Nómina', type: AccountType.cash, initial_balance: 20000 })).id;
    const card = await cards.create(userId, { name: 'Tarjeta anulable', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    cardId = card.id;
    // Ciclo anterior con deuda de 5 000 (cerrado a mano, como el scheduler) y ciclo abierto con 1 000.
    await creditTx.create(userId, { card_id: cardId, transaction_date: today, amount: 5000, description: 'compra vieja', is_installment: false, has_cashback: false });
    const first = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: first.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 5000 } });
    await prisma.creditCycle.create({
      data: { userId, cardId, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    await creditTx.create(userId, { card_id: cardId, transaction_date: today, amount: 1000, description: 'compra nueva', is_installment: false, has_cashback: false });
  });
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('pago de 3 000 en el ciclo abierto → la deuda y el débito regresan a su valor previo; ni ingreso ni gasto', async () => {
    const before = await cycles.computeCardBalances(cardId);
    expect(before.totalDebt.toFixed(2)).toBe('6000.00');
    const month = today.slice(0, 7);
    const statsBefore = (await stats.month(userId, month)).totals;

    const paid = await cycles.registerPayment(userId, cardId, { amount_paid: 3000, debit_account_id: payAcc });
    expect(paid).toMatchObject({ applied_to_previous: '3000.00', deuda_total: '3000.00' });
    expect(await balance(payAcc)).toBe('17000.00');
    const op = await lastPaymentOp();
    const alloc = await prisma.creditPaymentAllocation.findUniqueOrThrow({ where: { operationId: op } });
    expect(alloc).toMatchObject({ cardId, appliedPrevious: new Prisma.Decimal(3000), appliedCurrent: new Prisma.Decimal(0) });
    const item = await feedItem(op);
    expect(item).toMatchObject({ kind: 'card_payment', flow: 'out', reversible: true, reversal: null, reversal_block: null });

    const r = await reversals.reverse(userId, item.id);
    expect(r).toMatchObject({ kind: 'card_payment', amount: '3000.00', date: today, card: { id: cardId, deuda_ciclo_anterior: '5000.00', deuda_ciclo_actual: '1000.00', deuda_total: '6000.00' } });
    expect(await balance(payAcc)).toBe('20000.00');
    const after = await cycles.computeCardBalances(cardId);
    expect([after.prevDebt.toFixed(2), after.currentDebt.toFixed(2)]).toEqual([before.prevDebt.toFixed(2), before.currentDebt.toFixed(2)]);

    // La original NO se borra; ambas quedan marcadas y ninguna se puede anular.
    expect(await prisma.debitTransaction.count({ where: { operationId: op } })).toBe(1);
    const orig = await feedItem(op);
    expect(orig).toMatchObject({ reversal: { role: 'reversed', operation_id: r.reversal_operation_id, date: today }, reversible: false, reversal_block: null });
    const rev = await feedItem(r.reversal_operation_id);
    expect(rev).toMatchObject({ kind: 'card_payment', flow: 'in', signed_amount: null, reversal: { role: 'reversal', operation_id: op }, reversible: false });
    expect(rev.description).toBe('Anulación: Pago tarjeta: Tarjeta anulable');

    // Estadísticas igual (ni ingreso ni gasto).
    const statsAfter = (await stats.month(userId, month)).totals;
    expect([statsAfter.income, statsAfter.expense]).toEqual([statsBefore.income, statsBefore.expense]);

    // Anular dos veces → 409; anular la anulación → 409.
    expect(await rejection(reversals.reverse(userId, item.id))).toMatchObject({ status: 409, code: 'ALREADY_REVERSED' });
    expect(await rejection(reversals.reverse(userId, rev.id))).toMatchObject({ status: 409, code: 'NOT_REVERSIBLE' });
  });

  it('pago de un ciclo ya cerrado → rechazo con el mensaje (conciliar); el feed da el mismo motivo', async () => {
    await cycles.registerPayment(userId, cardId, { amount_paid: 500, debit_account_id: payAcc });
    const op = await lastPaymentOp();
    // El ciclo en que se pagó cierra (corte) y abre otro.
    const open = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: open.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 1000 } });
    const next = await prisma.creditCycle.create({
      data: { userId, cardId, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    const item = await feedItem(op);
    expect(item).toMatchObject({ reversible: false, reversal_block: LOCK_REV_CLOSED_CYCLE });
    expect(await rejection(reversals.reverse(userId, item.id))).toEqual({ status: 409, code: 'NOT_REVERSIBLE', message: LOCK_REV_CLOSED_CYCLE });
    // Se deja como estaba para el resto de casos.
    await prisma.creditCycle.delete({ where: { id: next.id } });
    await prisma.creditCycle.update({ where: { id: open.id }, data: { status: CycleStatus.open, closedAt: null, totalCharged: 0 } });
  });

  it('pago anterior a v1.25.0 (sin reparto guardado) → rechazo: conciliar con el banco', async () => {
    await cycles.registerPayment(userId, cardId, { amount_paid: 100, debit_account_id: payAcc });
    const op = await lastPaymentOp();
    await prisma.creditPaymentAllocation.delete({ where: { operationId: op } });
    const item = await feedItem(op);
    expect(item).toMatchObject({ reversible: false, reversal_block: LOCK_REV_LEGACY_PAYMENT });
    expect(await rejection(reversals.reverse(userId, item.id))).toMatchObject({ status: 409, code: 'NOT_REVERSIBLE', message: LOCK_REV_LEGACY_PAYMENT });
  });

  it('traspaso a una cuenta con tope (principal + sub) → regresa exacto al origen; con la misma Idempotency-Key, una sola anulación', async () => {
    const dest = await accounts.create(userId, {
      name: 'Ahorro con tope', type: AccountType.investment, initial_balance: 900,
      investment_config: { annual_rate: 10, payment_frequency: 'daily', weekdays_only: false, cap_amount: 1000 },
    });
    const fromBefore = await balance(payAcc);
    await accounts.transfer(userId, { from_account_id: payAcc, to_account_id: dest.id, amount: 300, transaction_date: today });
    const sub = await subOf(dest.id);
    expect([await balance(dest.id), sub!.currentBalance.toFixed(2)]).toEqual(['1000.00', '200.00']);
    const op = (await prisma.debitTransaction.findFirstOrThrow({ where: { userId, type: 'transfer_out', reversalOf: null }, orderBy: { createdAt: 'desc' } })).operationId!;
    const item = await feedItem(op);
    expect(item).toMatchObject({ kind: 'transfer', reversible: true });

    const key = randomUUID();
    const call = () =>
      idem.execute(userId, { method: 'POST', originalUrl: `/api/movements/debit/${item.id}/reverse`, body: undefined, headers: { 'idempotency-key': key } } as never, new FakeRes() as never, (s) =>
        reversals.reverse(userId, item.id, s),
      );
    const r1 = await call();
    const r2 = await call(); // respuesta perdida → reintento: misma respuesta, sin repetir
    expect(r2).toEqual(r1);
    expect(r1).toMatchObject({ kind: 'transfer', amount: '300.00', card: null });
    expect(await balance(payAcc)).toBe(fromBefore);
    expect([await balance(dest.id), (await subOf(dest.id))!.currentBalance.toFixed(2)]).toEqual(['900.00', '0.00']);
    expect(await prisma.debitTransaction.count({ where: { reversalOf: item.id } })).toBe(3); // sale sub + principal, entra origen
    const rev = await feedItem(r1.reversal_operation_id);
    expect(rev).toMatchObject({ kind: 'transfer', amount: '300.00', account: { id: dest.id }, counterpart: { id: payAcc }, reversal: { role: 'reversal' } });
  });

  it('traspaso de un corte mensual cerrado → rechazo: corrígelo en el corte', async () => {
    const other = await accounts.create(userId, { name: 'Otra', type: AccountType.cash, initial_balance: 0 });
    await accounts.transfer(userId, { from_account_id: payAcc, to_account_id: other.id, amount: 50, transaction_date: '2026-09-10' });
    await prisma.monthlyPeriod.create({ data: { userId, periodMonth: 9, periodYear: 2026, startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-09-30T00:00:00Z'), status: PeriodStatus.closed, closedAt: new Date() } });
    const op = (await prisma.debitTransaction.findFirstOrThrow({ where: { userId, accountId: other.id, type: 'transfer_in' } })).operationId!;
    const item = await feedItem(op);
    expect(item).toMatchObject({ reversible: false, reversal_block: LOCK_REV_CLOSED_PERIOD });
    expect(await rejection(reversals.reverse(userId, item.id))).toEqual({ status: 409, code: 'PERIOD_CLOSED', message: LOCK_REV_CLOSED_PERIOD });
  });

  it('un gasto no se anula (se edita o borra)', async () => {
    const exp = await accounts.applyExpense(userId, payAcc, new Prisma.Decimal(10), 'Café', civilToday(new Date()));
    expect(await rejection(reversals.reverse(userId, exp.transaction.id))).toMatchObject({ status: 409, code: 'NOT_REVERSIBLE' });
  });
});
