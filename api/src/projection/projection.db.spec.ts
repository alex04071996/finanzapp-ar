import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatsService } from '../stats/stats.service';
import { PlansService } from '../plans/plans.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import type { CreateRecurringTemplateDto } from '../recurring/dto/template.dto';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { dateStr } from '../common/serialize';
import { ProjectionService } from './projection.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — proyección contra la BD de DESARROLLO con un usuario desechable
// `zz_proj_*`. Datos de sep–nov 2026; "hoy" = 15-dic-2026 → bases sep, oct, nov;
// horizonte desde ene-2027.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_proj_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-12-15');

(RUN ? describe : describe.skip)('Fase 8b-2 — proyección (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles, events);
  const notifications = new NotificationsService(prisma);
  const stats = new StatsService(prisma);
  const plans = new PlansService(prisma, notifications);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  const projection = new ProjectionService(prisma, stats, plans);
  let userId = '';
  let cashId = '';
  let cardId = '';
  let dueMonth = '';

  const expense = (amount: number, date: string, category?: string) =>
    debitTx.create(userId, { account_id: cashId, type: 'expense', amount, description: `g ${amount}`, transaction_date: date, category } as CreateDebitTransactionDto);
  const deposit = (amount: number, date: string) =>
    debitTx.create(userId, { account_id: cashId, type: 'deposit', amount, description: 'nómina', transaction_date: date, category: 'NOMINA' } as CreateDebitTransactionDto);

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo proj', type: AccountType.cash, initial_balance: 50000 })).id;
    // El saldo inicial se registra como depósito de HOY (real); se quita para que el
    // primer mes con datos sea septiembre (el saldo de la cuenta no cambia).
    await prisma.debitTransaction.deleteMany({ where: { userId, type: 'deposit' } });
    for (const [m, v] of [['09', 3000], ['10', 3300], ['11', 3600]] as const) {
      await deposit(20000, `2026-${m}-01`);
      await expense(v, `2026-${m}-12`, 'SUPERMERCADO');
    }
    // Renta recurrente (movimientos vinculados): va en "fijos", no en el variable.
    const renta = await tpl.create(userId, { kind: 'debit_expense', account_id: cashId, description: 'Renta', amount: 5000, frequency: 'monthly', start_date: '2026-09-05', end_type: 'none', mode: 'confirm', category: 'HOGAR_SERVICIOS' } as CreateRecurringTemplateDto, at('2026-09-01'));
    await occ.generateForUser(userId, at('2026-11-30'));
    for (const day of ['2026-09-05', '2026-10-05', '2026-11-05']) await occ.confirm(userId, renta.id, day, {}, undefined, at('2026-11-30'));
    // Compra a 6 meses de 6 000 en octubre con 4 cuotas restantes (va por cuota, no en el variable).
    cardId = (await cards.create(userId, { name: 'Tarjeta proj', cut_off_day: 10, payment_due_day: 28, reminder_days_before: 2 })).id;
    const open = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: 'open' } });
    dueMonth = dateStr(open.paymentDue).slice(0, 7);
    await prisma.creditTransaction.create({
      data: {
        userId, cardId, cycleId: open.id, transactionDate: new Date('2026-10-10T00:00:00Z'), amount: new Prisma.Decimal(6000), description: 'Laptop a meses',
        isInstallment: true, totalInstallments: 6, installmentsRemaining: 4, installmentAmount: new Prisma.Decimal(1000), hasCashback: false,
      },
    });
  });
  afterAll(async () => {
    if (userId) {
      await prisma.recurringTemplate.deleteMany({ where: { userId, occurrences: { none: {} } } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it('desglosada: compra a meses por cuota (no en el variable), recurrente una sola vez, cuotas hasta su mes real', async () => {
    const p = await projection.projection(userId, 12, NOW);
    expect(p.basis).toMatchObject({ months: ['2026-09', '2026-10', '2026-11'], complete: true, income_avg: '20000.00', variable_avg: '3300.00' });
    // Gasto total (vista general) sí incluye la renta y la compra completa: (3000+5000)+(3300+5000+6000)+(3600+5000) / 3.
    expect(p.basis.expense_avg).toBe('10300.00');
    const jan = p.months[0]!;
    expect(jan).toMatchObject({ month: '2027-01', income: '20000.00', variable_expense: '3300.00', fixed: '5000.00', fixed_estimated: '0.00', contributions: '0.00' });
    // Cuotas: 4 restantes desde el mes del pago del ciclo abierto.
    const withCuota = p.months.filter((m) => m.installments === '1000.00').map((m) => m.month);
    const expected = [0, 1, 2, 3].map((k) => { const d = new Date(Date.UTC(Number(dueMonth.slice(0, 4)), Number(dueMonth.slice(5)) - 1 + k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; }).filter((m) => m >= '2027-01');
    expect(withCuota).toEqual(expected);
    expect(p.installment_items).toEqual([expect.objectContaining({ description: 'Laptop a meses', monthly: '1000.00', first_month: dueMonth, last_month: expected.at(-1) ?? dueMonth })]);
    // Libre = 20000 − 3300 − 5000 − cuota; saldo = disponible + Σ libre después de aportaciones.
    const free = (m: (typeof p.months)[number]) => (20000 - 3300 - 5000 - Number(m.installments)).toFixed(2);
    expect(p.months.map((m) => m.free)).toEqual(p.months.map(free));
    let bal = Number(p.starting_balance);
    expect(p.months.map((m) => (bal += Number(m.free_after)).toFixed(2))).toEqual(p.months.map((m) => m.balance));
  });

  it('aportaciones a metas y prioridad con libre insuficiente; colchón', async () => {
    const meta = await plans.create(userId, { kind: 'saving', name: 'Casa', target_amount: 200000, target_date: '2027-06-30' }, at('2026-12-01'));
    await plans.create(userId, { kind: 'saving', name: 'Viaje', target_amount: 30000, target_date: '2027-03-31' }, at('2026-12-01'));
    await tpl.create(userId, { kind: 'plan_contribution', plan_id: meta.id, description: 'Aportación casa', amount: 2000, frequency: 'monthly', start_date: '2027-01-15', end_type: 'none', mode: 'confirm' } as CreateRecurringTemplateDto, at('2026-12-01'));
    const p = await projection.projection(userId, 6, NOW);
    expect(p.months[0]).toMatchObject({ contributions: '2000.00' });
    expect(Number(p.months[0]!.free_after)).toBeCloseTo(Number(p.months[0]!.free) - 2000, 2);
    // Libre ~ 10 700/mes no alcanza para Casa (~ 33 334/mes): queda parcial y Viaje sin cubrir.
    expect(p.priority.plans.map((x) => [x.name, x.status])).toEqual([['Casa', 'partial'], ['Viaje', 'uncovered']]);
    expect(p.priority.plans[0]!.allocated_monthly).toBe(p.priority.free_monthly);
    // Colchón por encima del saldo → todos los meses marcados.
    await projection.updateSettings(userId, 999999, NOW);
    const c = await projection.projection(userId, 3, NOW);
    expect(c.cushion).toBe('999999.00');
    expect(c.below_cushion_months).toEqual(c.months.map((m) => m.month));
    await projection.updateSettings(userId, 0, NOW);
  });

  it('el simulador no persiste nada y respeta el horizonte', async () => {
    const counts = async () => Promise.all([
      prisma.debitTransaction.count({ where: { userId } }), prisma.creditTransaction.count({ where: { userId } }),
      prisma.plan.count({ where: { userId } }), prisma.planContribution.count({ where: { userId } }),
      prisma.recurringTemplate.count({ where: { userId } }), prisma.debitAccount.findUniqueOrThrow({ where: { id: cashId } }).then((a) => a.currentBalance.toFixed(2)),
    ]);
    const before = await counts();
    const s = await projection.simulate(userId, { amount: 24000, month: '2027-02', horizon: 6 }, NOW);
    expect(s.options.map((o) => [o.installments, o.monthly])).toEqual([[1, '24000.00'], [3, '8000.00'], [6, '4000.00'], [9, '2666.67'], [12, '2000.00'], [18, '1333.33'], [24, '1000.00']]);
    expect(Number(s.options[0]!.min_balance)).toBeLessThan(Number(s.options[6]!.min_balance));
    expect(await counts()).toEqual(before);
    await expect(projection.simulate(userId, { amount: 1, month: '2026-12', horizon: 3 }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it('menos de 3 meses completos: se indica y se promedia lo que hay', async () => {
    const p = await projection.projection(userId, 3, at('2026-11-15')); // bases: sep y oct
    expect(p.basis).toMatchObject({ months: ['2026-09', '2026-10'], complete: false, income_avg: '20000.00', variable_avg: '3150.00' });
    const none = await projection.projection(userId, 3, at('2026-09-20'));
    expect(none).toMatchObject({ available: false, months: [], general: [] });
  });
});
