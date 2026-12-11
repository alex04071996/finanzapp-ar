import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatsService } from '../stats/stats.service';
import { BudgetService } from '../budget/budget.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { PlansService } from '../plans/plans.service';
import { ProjectionService } from '../projection/projection.service';
import { SummaryService } from '../summary/summary.service';
import { MovementsService } from '../movements/movements.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { LoansGivenService } from './loans-given.service';
import { LoansService } from './loans.service';
import { LoansExportService } from './loans-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — préstamos OTORGADOS contra la BD de DESARROLLO con un usuario
// desechable `zz_lgiven_*`: salida y cobros fuera de Estadísticas, presupuesto y
// proyección; cobro hasta lo pendiente; cancelar guarda el no recuperado sin
// borrar; "por cobrar" solo de los activos; paquete = endpoint.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_lgiven_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-11-20');

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Fase 9-2 — préstamos otorgados (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const cycles = new CyclesService(prisma, accounts);
  const notifications = new NotificationsService(prisma);
  const stats = new StatsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const budget = new BudgetService(prisma, stats, notifications, config);
  const plans = new PlansService(prisma, notifications);
  const projection = new ProjectionService(prisma, stats, plans);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const given = new LoansGivenService(prisma, accounts);
  const loans = new LoansService(prisma, accounts, occ, given);
  const exporter = new LoansExportService(loans, config, given);
  let userId = '';
  let cashId = '';
  let otherId = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const snapshot = async () => {
    const [sep, oct, nov, b, p] = await Promise.all([
      stats.month(userId, '2026-09'),
      stats.month(userId, '2026-10'),
      stats.month(userId, '2026-11'),
      budget.month(userId, '2026-10', NOW),
      projection.projection(userId, 3, NOW),
    ]);
    return {
      stats: [sep, oct, nov].map((m) => [m.totals.expense, m.totals.income]),
      budget: b.global.spent,
      projection: { basis: p.basis, months: p.months.map((m) => [m.income, m.variable_expense, m.fixed, m.free]) },
    };
  };

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina lg', type: AccountType.cash, initial_balance: 50000 })).id;
    otherId = (await accounts.create(userId, { name: 'Ahorro lg', type: AccountType.cash, initial_balance: 0 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId, type: 'deposit' } });
    for (const m of ['09', '10']) {
      await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 20000, description: 'nómina', transaction_date: `2026-${m}-01`, category: 'NOMINA' } as CreateDebitTransactionDto);
      await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 3000, description: 'súper', transaction_date: `2026-${m}-12`, category: 'SUPERMERCADO' } as CreateDebitTransactionDto);
    }
  });
  async function cleanup(id: string) {
    await prisma.loanGiven.deleteMany({ where: { userId: id } });
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('otorgar y cobrar NO alteran Estadísticas, presupuesto ni proyección; sí los saldos', async () => {
    const before = await snapshot();
    const startBalance = await balance(cashId);
    const l = await given.create(userId, { borrower: 'Primo Luis', amount: 5000, date: '2026-10-05', account_id: cashId, note: 'para el coche' }, NOW);
    expect(l).toMatchObject({ status: 'active', principal: '5000.00', collected: '0.00', outstanding: '5000.00', written_off: null, account: { id: cashId } });
    expect(await balance(cashId)).toBe((Number(startBalance) - 5000).toFixed(2));
    await given.collect(userId, l.id, { amount: 1500, date: '2026-10-20' }, NOW);
    await given.collect(userId, l.id, { amount: 1000, date: '2026-11-10', account_id: otherId }, NOW);
    expect(await balance(otherId)).toBe('1000.00');
    expect(await snapshot()).toEqual(before);
    const types = await prisma.debitTransaction.findMany({ where: { userId, type: { in: ['loan_given', 'loan_collection'] } }, select: { type: true, category: true, incomeCategory: true } });
    expect(types.map((t) => t.type).sort()).toEqual(['loan_collection', 'loan_collection', 'loan_given']);
    expect(types.every((t) => t.category === null && t.incomeCategory === null)).toBe(true);
    const feed = await movements.list(userId, { kind: ['loan'] });
    expect(feed.items.map((m) => m.flow).sort()).toEqual(['in', 'in', 'out']);
  });

  it('cobro: hasta lo pendiente, fecha válida; el que llega a 0 lo cierra; "marcar cobrado" registra el resto', async () => {
    const l = (await given.list(userId)).items.find((i) => i.borrower === 'Primo Luis')!;
    expect(l.outstanding).toBe('2500.00');
    expect(await status(given.collect(userId, l.id, { amount: 2500.01, date: '2026-11-15' }, NOW))).toBe(400);
    expect(await status(given.collect(userId, l.id, { amount: 10, date: '2026-12-01' }, NOW))).toBe(400); // futura
    expect(await status(given.collect(userId, l.id, { amount: 10, date: '2026-10-01' }, NOW))).toBe(400); // antes del préstamo
    const done = await given.collect(userId, l.id, { date: '2026-11-18', amount: 'rest' }, NOW);
    expect(done).toMatchObject({ status: 'collected', collected: '5000.00', outstanding: '0.00' });
    expect(done.collections.map((c) => c.amount)).toEqual(['2500.00', '1000.00', '1500.00']);
    expect(await status(given.collect(userId, l.id, { amount: 1, date: '2026-11-18' }, NOW))).toBe(400);
    expect(await status(given.cancel(userId, l.id, {}, NOW))).toBe(400);
  });

  it('cancelar: el pendiente queda como no recuperado, sin movimiento ni gasto; el registro se conserva', async () => {
    const before = await snapshot();
    const l = await given.create(userId, { borrower: 'Vecino', amount: 3000, date: '2026-10-10', account_id: cashId }, NOW);
    await given.collect(userId, l.id, { amount: 800, date: '2026-10-25' }, NOW);
    const movs = await prisma.debitTransaction.count({ where: { userId } });
    const balanceBefore = await balance(cashId);
    const c = await given.cancel(userId, l.id, { note: 'se mudó' }, NOW);
    expect(c).toMatchObject({ status: 'cancelled', written_off: '2200.00', outstanding: '0.00', collected: '800.00', note: 'se mudó' });
    expect(c.cancelled_at).not.toBeNull();
    expect(await prisma.debitTransaction.count({ where: { userId } })).toBe(movs);
    expect(await balance(cashId)).toBe(balanceBefore);
    expect(await prisma.loanGiven.count({ where: { id: l.id } })).toBe(1);
    expect(await snapshot()).toEqual(before);
  });

  it('"por cobrar" suma solo los activos (Resumen, lista y paquete = endpoint)', async () => {
    const a = await given.create(userId, { borrower: 'Hermana', amount: 1200, date: '2026-11-01', account_id: cashId }, NOW);
    await given.collect(userId, a.id, { amount: 200, date: '2026-11-05' }, NOW);
    const list = await given.list(userId);
    expect(list.totals).toEqual({ receivable: '1000.00', active_count: 1 });
    expect(list.items[0]!.borrower).toBe('Hermana'); // activos primero
    expect((await summary.getSnapshot(userId)).loans).toEqual({ received_outstanding: '0.00', receivable: '1000.00' });
    expect((await loans.syncSection(userId, NOW)).given).toEqual(list);
    expect(await status(given.create(userId, { borrower: 'X', amount: 10, date: '2026-12-31', account_id: cashId }, NOW))).toBe(400);
    expect(await status(given.create(userId, { borrower: '   ', amount: 10, date: '2026-11-01', account_id: cashId }, NOW))).toBe(400);
  });

  it('"¿y si…?" con crédito: enganche en el mes de compra y cuotas desde el mes siguiente (no guarda nada)', async () => {
    const p = await projection.projection(userId, 3, NOW);
    const month = p.months[0]!.month;
    const sim = await projection.simulate(userId, { amount: 12000, month, horizon: 3, credit: { down: 2000, rate: 24, term: 6, frequency: 'monthly', vat: true } }, NOW);
    expect(sim.credit).toMatchObject({ down_payment: '2000.00', financed: '10000.00', payment: '1804.59', total_paid: '12827.52', outflows: ['2000.00', '1804.59', '1804.59'], beyond_horizon: 4 });
    expect(sim.options.map((o) => o.installments)).toContain(1);
    expect(await status(projection.simulate(userId, { amount: 1000, month, horizon: 3, credit: { down: 1000, rate: 24, term: 6, frequency: 'monthly', vat: true } }, NOW))).toBe(400);
    expect(await prisma.loan.count({ where: { userId } })).toBe(0);
  });

  it('Excel de la lista: hojas Recibidos y Otorgados', async () => {
    const x = await exporter.exportList(userId);
    expect(x.filename).toBe('prestamos.xlsx');
    expect(x.buffer.length).toBeGreaterThan(1000);
  });
});
