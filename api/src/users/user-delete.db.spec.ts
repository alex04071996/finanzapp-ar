import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, CycleStatus, PeriodStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { MovementReversalService } from '../movements/movement-reversal.service';
import { NotificationsService } from '../notifications/notifications.service';
import { JobsService } from '../jobs/jobs.service';
import { civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — borrar un usuario con TODOS los tipos de entidad (cortes con conciliación,
// crédito, débito con sub-apartado, anulaciones, recurrentes, metas, presupuesto, préstamos,
// inversiones, inmuebles, bolsa, trabajos con devoluciones, alertas, sesiones…) sin fallar ni
// dejar huérfanos. Antes de la 12-1 fallaba: monthly_reconciliation colgaba del periodo (cascada
// de 2.º nivel) y su FK NO ACTION a la cuenta se revisaba antes de borrarla. Sin endpoint nuevo.
//
// Huérfanos: 0 filas con ese user_id en TODAS las tablas que lo tienen (information_schema) y,
// en las que no lo tienen, el mismo conteo que antes de crear al usuario.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_deluser_';
const D = (v: number | string) => new Prisma.Decimal(v);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

(RUN ? describe : describe.skip)('Fase 12-1 — borrar un usuario completo (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const reversals = new MovementReversalService(prisma, accounts, cycles);
  const notifications = new NotificationsService(prisma);
  const jobs = new JobsService(prisma, accounts);
  const today = dateStr(civilToday(new Date()));
  let userId = '';
  let inviteCode = '';

  async function tables(): Promise<{ withUser: string[]; without: string[] }> {
    const rows = await prisma.$queryRaw<{ table_name: string; has_user: boolean }[]>`
      SELECT t.table_name, EXISTS (
               SELECT 1 FROM information_schema.columns c
                WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'user_id') AS has_user
        FROM information_schema.tables t
       WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations'
       ORDER BY 1`;
    return { withUser: rows.filter((r) => r.has_user).map((r) => r.table_name), without: rows.filter((r) => !r.has_user).map((r) => r.table_name) };
  }
  async function counts(names: string[], where = ''): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const n of names) {
      const [{ c }] = await prisma.$queryRawUnsafe<{ c: bigint }[]>(`SELECT count(*) AS c FROM "${n}" ${where}`);
      out[n] = Number(c);
    }
    return out;
  }

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    await prisma.invitationCode.deleteMany({ where: { code: { startsWith: 'ZZDEL' } } });
  });
  afterAll(async () => {
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    if (inviteCode) await prisma.invitationCode.deleteMany({ where: { code: inviteCode } });
    await prisma.$disconnect();
  });

  it('borra un usuario con todos los tipos de entidad, sin fallar ni dejar huérfanos', async () => {
    const { withUser, without } = await tables();
    const before = await counts(without);

    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    const u = userId;

    // ── Identidad ──
    await prisma.securityQuestion.create({ data: { userId: u, questionIndex: 0, answerHash: 'x' } });
    await prisma.session.create({ data: { userId: u, tokenHash: `zz-${randomUUID()}`, deviceType: 'web', expiresAt: new Date(Date.now() + 86_400_000) } });
    await prisma.idempotencyKey.create({ data: { userId: u, key: randomUUID(), endpoint: 'POST /x', requestHash: 'h', responseStatus: 201, responseBody: {} } });
    inviteCode = `ZZDEL${Date.now()}`;
    await prisma.invitationCode.create({ data: { code: inviteCode, usedBy: u } });
    await prisma.clientError.create({ data: { userId: u, clientId: randomUUID(), occurredAt: new Date(), message: 'x', appVersion: '1.21.0', platform: 'android', source: 'boundary' } });

    // ── Débito: cuenta con tope (sub-apartado), gasto, traspaso y su anulación ──
    const main = await accounts.create(u, {
      name: 'Principal', type: AccountType.investment, initial_balance: 900,
      investment_config: { annual_rate: 10, payment_frequency: 'daily', weekdays_only: false, cap_amount: 1000 },
    });
    await accounts.applyDeposit(u, main.id, D(9000), 'Nómina', civilToday(new Date())); // 1000 principal + 8900 sub
    const other = await accounts.create(u, { name: 'Otra', type: AccountType.cash, initial_balance: 500 });
    await accounts.applyExpense(u, main.id, D(50), 'Café', civilToday(new Date()));
    await accounts.transfer(u, { from_account_id: main.id, to_account_id: other.id, amount: 100, transaction_date: today });
    const tOut = await prisma.debitTransaction.findFirstOrThrow({ where: { userId: u, type: 'transfer_out' } });
    await reversals.reverse(u, tOut.id);

    // ── Crédito: compra a meses con cashback, ciclo cerrado, pago (reparto) y su anulación, ajustes ──
    const card = await cards.create(u, { name: 'Tarjeta', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    await creditTx.create(u, { card_id: card.id, transaction_date: today, amount: 1200, description: 'TV', is_installment: true, total_installments: 6, has_cashback: true, cashback_percentage: 1 } as never);
    const first = await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card.id, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: first.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 200 } });
    const open = await prisma.creditCycle.create({ data: { userId: u, cardId: card.id, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open } });
    await cycles.registerPayment(u, card.id, { amount_paid: 100, debit_account_id: main.id });
    const pay = await prisma.debitTransaction.findFirstOrThrow({ where: { userId: u, type: 'credit_payment' } });
    await reversals.reverse(u, pay.id);
    await prisma.cashbackRedemption.create({ data: { userId: u, cardId: card.id, amount: 1, description: 'x' } });
    await prisma.cashbackAdjustment.create({ data: { userId: u, cardId: card.id, previousBalance: 0, newBalance: 1, adjustmentAmount: 1 } });
    await prisma.creditAdjustment.create({ data: { userId: u, cardId: card.id, cycleId: open.id, kind: 'charge', reason: 'fee', amount: 10, bankBalance: 0, appBalance: 0, adjustmentDate: civilToday(new Date()) } });

    // ── Corte mensual cerrado con conciliación (la causa del error) — también sin user_id (trigger) ──
    const period = await prisma.monthlyPeriod.create({ data: { userId: u, periodMonth: 9, periodYear: 2026, startDate: day('2026-09-01'), endDate: day('2026-09-30'), status: PeriodStatus.closed, closedAt: new Date() } });
    await prisma.monthlyReconciliation.create({ data: { userId: u, periodId: period.id, accountId: main.id, calculatedBalance: 0, reportedBalance: 0, difference: 0 } });
    await prisma.$executeRaw`INSERT INTO monthly_reconciliation (id, period_id, account_id, calculated_balance, reported_balance, difference)
                             VALUES (${randomUUID()}, ${period.id}, ${other.id}, 0, 0, 0)`;
    expect(await prisma.monthlyReconciliation.count({ where: { userId: u } })).toBe(2); // el trigger llenó user_id

    // ── Patrimonio y avisos ──
    await prisma.monthlySnapshot.create({ data: { userId: u, month: day('2026-11-01'), debitTotal: 1, source: 'auto' } });
    await prisma.dailySnapshot.create({ data: { userId: u, date: day('2026-11-30'), debitTotal: 1, source: 'auto' } });
    await prisma.dailyAccountBalance.create({ data: { userId: u, accountId: main.id, accountName: 'Principal', date: day('2026-11-30'), balance: 1 } });
    const n = await notifications.send({ userId: u, type: 'dividend_due', title: 'x', message: 'x', referenceId: 'k' });
    await notifications.markRead(n.id, u);
    await notifications.send({ userId: u, type: 'monthly_cut_reminder', title: 'x', message: 'x' });

    // ── Recurrentes, metas y presupuesto ──
    const tpl = await prisma.recurringTemplate.create({ data: { userId: u, kind: 'debit_expense', description: 'Renta', frequency: 'monthly', startDate: day('2026-11-01'), accountId: main.id, amount: 100 } });
    await prisma.recurringOccurrence.create({ data: { userId: u, templateId: tpl.id, dueDate: day('2026-11-01') } });
    await prisma.statsKnownGap.create({ data: { userId: u, fromMonth: '2026-06', toMonth: '2026-07', message: 'Hueco de prueba' } }); // Fase 13-1
    // Fase 12-3: sugerencias de recurrentes (cuenta y tarjeta, una descartada) y su alerta agrupada.
    await prisma.recurringSuggestion.create({ data: { userId: u, fingerprint: 'netflix|debit', direction: 'expense', source: 'debit', accountId: main.id, descriptionNorm: 'netflix', description: 'Netflix', frequency: 'monthly', amount: 219, nextDate: day('2026-12-10'), occurrences: [] } });
    await prisma.recurringSuggestion.create({ data: { userId: u, fingerprint: 'spotify|credit', direction: 'expense', source: 'credit', cardId: card.id, descriptionNorm: 'spotify', description: 'Spotify', frequency: 'monthly', amount: 99, nextDate: day('2026-12-03'), occurrences: [], status: 'dismissed', dismissedAt: new Date() } });
    await notifications.send({ userId: u, type: 'recurring_suggestions', title: 'Hay 1 recurrente sugerida', message: 'x', referenceId: 'r1' });
    const plan = await prisma.plan.create({ data: { userId: u, kind: 'saving', name: 'Meta', targetAmount: 1000 } });
    await prisma.planContribution.create({ data: { userId: u, planId: plan.id, date: day('2026-11-01'), amount: 10 } });
    await prisma.budgetLimit.create({ data: { userId: u, key: 'OTROS', fromMonth: day('2026-11-01'), amount: 100 } as never });
    await prisma.budgetMonthOverride.create({ data: { userId: u, key: 'OTROS', month: day('2026-11-01'), amount: 50 } });
    await prisma.budgetAlertSent.create({ data: { userId: u, month: day('2026-11-01'), key: 'OTROS', level: 'over' } });

    // ── Préstamos recibidos y otorgados ──
    const loanTx = await accounts.applyLoanMovementInTx(prisma as never, u, other.id, D(10), 'Pago préstamo', civilToday(new Date()), 'out');
    const loanTxId = loanTx.transactionId;
    const loan = await prisma.loan.create({
      data: { userId: u, kind: 'personal', lender: 'Banco', principal: 1000, annualRate: 12, termPayments: 12, frequency: 'monthly', vatOnInterest: false, firstPaymentDate: day('2026-12-01'), disbursementDate: day('2026-11-01'), accountId: other.id, registerDisbursement: false } as never,
    });
    await prisma.loanScheduleRow.create({ data: { loanId: loan.id, number: 1, dueDate: day('2026-12-01'), payment: 89, principal: 79, interest: 10, vat: 0, balance: 921 } });
    await prisma.loanPayment.create({ data: { userId: u, loanId: loan.id, date: day('2026-12-01'), amount: 10, principal: 10, interest: 0, vat: 0, debitTransactionId: loanTxId } });
    await prisma.loanPrepayment.create({ data: { loanId: loan.id, date: day('2026-12-01'), amount: 10, mode: 'reduce_term', debitTransactionId: loanTxId } });
    await prisma.loanReconciliation.create({ data: { loanId: loan.id, date: day('2026-12-01'), bankBalance: 1, appBalance: 1, difference: 0, adopted: false } });
    const given = await prisma.loanGiven.create({ data: { userId: u, borrower: 'Primo', principal: 10, date: day('2026-11-01'), accountId: other.id, debitTransactionId: loanTxId } });
    await prisma.loanGivenCollection.create({ data: { userId: u, loanGivenId: given.id, date: day('2026-11-15'), amount: 5, accountId: other.id, debitTransactionId: loanTxId } });
    // Como lo escribiría una versión < v1.25.0 (sin user_id): el trigger lo toma del préstamo.
    await prisma.$executeRaw`INSERT INTO loan_given_collections (id, loan_given_id, date, amount, account_id, debit_transaction_id)
                             VALUES (${randomUUID()}, ${given.id}, '2026-11-16', 1, ${other.id}, ${loanTxId})`;
    expect(await prisma.loanGivenCollection.count({ where: { userId: u } })).toBe(2);

    // ── Inversiones a plazo, inmuebles y bolsa ──
    await prisma.termInvestment.create({ data: { userId: u, institution: 'Cetes', type: 'AL_VENCIMIENTO', amount: 100, annualRate: 10, dayBasis: 360, startDate: day('2026-11-01'), maturityDate: day('2027-02-01'), isrRatesApplied: [], sourceAccountId: other.id, outflowRecorded: false } });
    const prop = await prisma.property.create({ data: { userId: u, name: 'Depa', type: 'departamento', purchaseDate: day('2020-01-01'), purchasePrice: 1000 } });
    await prisma.propertyValuation.create({ data: { userId: u, propertyId: prop.id, date: day('2020-01-01'), value: 1000, isInitial: true } as never });
    await prisma.rentalContract.create({ data: { userId: u, propertyId: prop.id, tenant: 'Inquilino', amount: 100, paymentDay: 5, accountId: other.id, startDate: day('2026-01-01') } });
    const broker = await prisma.broker.create({ data: { userId: u, name: 'Casa' } });
    const inst = await prisma.instrument.create({ data: { userId: u, ticker: 'ZZDEL' } });
    await prisma.trade.create({ data: { userId: u, brokerId: broker.id, instrumentId: inst.id, side: 'buy', date: day('2026-11-01'), titles: 1, price: 1 } });
    await prisma.dividend.create({ data: { userId: u, brokerId: broker.id, instrumentId: inst.id, date: day('2026-11-01'), net: 1 } as never });
    await prisma.expectedDividendResolution.create({ data: { userId: u, brokerId: broker.id, instrumentId: inst.id, month: day('2026-11-01'), dueDate: day('2026-11-15'), status: 'skipped' } });
    await prisma.brokerCashMovement.create({ data: { userId: u, brokerId: broker.id, kind: 'opening', date: day('2026-11-01'), amount: 100 } });
    await prisma.instrumentPrice.create({ data: { userId: u, instrumentId: inst.id, date: day('2026-11-01'), price: 1 } });

    // ── Ingresos extra: cliente, trabajo con cobro esperado, venta cobrada con devolución y costo ligado ──
    await jobs.create(u, { client_name: 'Cliente', description: 'Trabajo', agreed_amount: 100, date: today } as never);
    const sale = await jobs.quickSale(u, { description: 'Silla', kind: 'item', origin: 'Feria', account_id: other.id, date: today, net_amount: 300 } as never);
    await jobs.addRefund(u, sale.id, { account_id: other.id, date: today, amount: 100 });
    await prisma.debitTransaction.updateMany({ where: { userId: u, type: 'expense' }, data: { jobId: sale.id } });

    // Cada tabla con user_id tiene filas del usuario (la prueba cubre todos los tipos de entidad).
    const mine = await counts(withUser, `WHERE user_id = '${u}'`);
    const empty = Object.entries(mine).filter(([, c]) => c === 0).map(([t]) => t);
    expect(empty).toEqual([]);

    // ── El borrado ──
    await prisma.user.delete({ where: { id: u } });
    userId = '';

    const left = await counts(withUser, `WHERE user_id = '${u}'`);
    expect(Object.entries(left).filter(([, c]) => c > 0)).toEqual([]);
    // El código de invitación es de la instancia: queda, sin quién lo usó.
    expect((await prisma.invitationCode.findUniqueOrThrow({ where: { code: inviteCode } })).usedBy).toBeNull();
    await prisma.invitationCode.delete({ where: { code: inviteCode } });
    inviteCode = '';
    expect(await counts(without)).toEqual(before); // sin huérfanos en las tablas sin user_id
  });
});
