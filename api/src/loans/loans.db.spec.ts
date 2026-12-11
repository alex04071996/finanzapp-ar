import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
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
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import { signedAmount } from '../snapshots/daily-reconstruct';
import { fixedPayment, periodRate } from './amortization';
import { LoansService } from './loans.service';
import { LoansGivenService } from './loans-given.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-1 — préstamos RECIBIDOS contra la BD de DESARROLLO con un usuario
// desechable `zz_loan_*`. 10 000 al 24 % con IVA, 6 pagos mensuales desde el
// 15-oct-2026 (la tabla con IVA de amortization.spec: cuota 1 804.59).
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_loan_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const CREATED = at('2026-09-20');
const NOW = at('2026-11-20');

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Fase 9-1 — préstamos recibidos (BD de dev)', () => {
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
  const budget = new BudgetService(prisma, stats, notifications, new InstanceConfigService(prisma, events));
  const plans = new PlansService(prisma, notifications);
  const projection = new ProjectionService(prisma, stats, plans);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const loans = new LoansService(prisma, accounts, occ, new LoansGivenService(prisma, accounts));
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  let userId = '';
  let cashId = '';
  let loanId = '';
  let templateId = '';

  const balance = async () => (await prisma.debitAccount.findUniqueOrThrow({ where: { id: cashId } })).currentBalance.toFixed(2);

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina loan', type: AccountType.cash, initial_balance: 50000 })).id;
  });
  async function cleanup(id: string) {
    await prisma.loanPayment.deleteMany({ where: { userId: id } });
    await prisma.loanPrepayment.deleteMany({ where: { loan: { userId: id } } });
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.recurringOccurrence.deleteMany({ where: { template: { userId: id } } });
    await prisma.recurringTemplate.deleteMany({ where: { userId: id } });
    await prisma.loan.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('alta con desembolso: tabla, plantilla con confirmación y depósito loan_disbursement', async () => {
    const d = await loans.create(
      userId,
      { kind: 'personal', lender: 'Banco Prueba', principal: 10000, annual_rate: 24, term_payments: 6, frequency: 'monthly', first_payment_date: '2026-10-15', disbursement_date: '2026-09-15', account_id: cashId, register_disbursement: true },
      CREATED,
    );
    loanId = d.id;
    templateId = d.template_id!;
    expect(d).toMatchObject({ vat_on_interest: true, outstanding: '10000.00', payments_left: 6, current_payment: '1804.59', next_due: '2026-10-15', last_due: '2027-03-15' });
    expect(d.schedule[0]).toMatchObject({ number: 1, payment: '1804.59', principal: '1572.59', interest: '200.00', vat: '32.00', paid: false });
    expect(await balance()).toBe('60000.00');
    const t = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect(t).toMatchObject({ kind: 'loan_payment', loanId, mode: 'confirm', maxOccurrences: 6 });
    const dis = await prisma.debitTransaction.findMany({ where: { userId, type: 'loan_disbursement' } });
    expect(dis.map((x) => x.amount.toFixed(2))).toEqual(['10000.00']);
  });

  it('alta sin desembolso: no mueve la cuenta', async () => {
    const before = await balance();
    const d = await loans.create(
      userId,
      { kind: 'informal', lender: 'Tío', principal: 1200, annual_rate: 0, term_payments: 3, frequency: 'monthly', first_payment_date: '2027-01-10', disbursement_date: '2026-11-01', account_id: cashId, register_disbursement: false },
      CREATED,
    );
    expect(d).toMatchObject({ vat_on_interest: false, current_payment: '400.00' });
    expect(await balance()).toBe(before);
    // Se quita para no mezclarlo con el resto (sin pagos ni movimientos).
    await prisma.recurringOccurrence.deleteMany({ where: { template: { loanId: d.id } } });
    await prisma.recurringTemplate.deleteMany({ where: { loanId: d.id } });
    await prisma.loan.delete({ where: { id: d.id } });
  });

  it('confirmar pagos: desglose capital/interés/IVA, fila pagada; doble confirmación → 409', async () => {
    await occ.generateForUser(userId, NOW);
    for (const day of ['2026-10-15', '2026-11-15']) await occ.confirm(userId, templateId, day, {}, undefined, NOW);
    expect(await status(occ.confirm(userId, templateId, '2026-10-15', {}, undefined, NOW))).toBe(409);
    // La plantilla sigue la tabla: no se edita ni se borra desde Recurrentes.
    expect(await status(tpl.update(userId, templateId, { description: 'x' }, NOW))).toBe(400);
    expect(await status(tpl.remove(userId, templateId))).toBe(400);
    expect(await status(occ.skip(userId, templateId, '2026-12-15', undefined, NOW))).toBe(400);
    expect(await balance()).toBe((60000 - 2 * 1804.59).toFixed(2));
    const pays = await prisma.loanPayment.findMany({ where: { loanId }, orderBy: { date: 'asc' } });
    expect(pays.map((p) => [p.amount, p.principal, p.interest, p.vat].map((x) => x.toFixed(2)))).toEqual([
      ['1804.59', '1572.59', '200.00', '32.00'],
      ['1804.59', '1609.07', '168.55', '26.97'],
    ]);
    const d = await loans.detail(userId, loanId);
    expect(d).toMatchObject({ outstanding: '6818.34', payments_made: 2, paid_principal: '3181.66', paid_interest: '368.55', paid_vat: '58.97', next_due: '2026-12-15' });
    expect(d.schedule.filter((r) => r.paid).map((r) => r.number)).toEqual([1, 2]);
  });

  it('Estadísticas y presupuesto: el capital NO es gasto; interés + IVA sí (Comisiones e intereses)', async () => {
    const oct = await stats.month(userId, '2026-10');
    expect(oct.totals.expense).toBe('232.00');
    expect(oct.categories.find((c) => c.category === 'COMISIONES_INTERESES')?.amount).toBe('232.00');
    // El desembolso no es ingreso.
    expect((await stats.month(userId, '2026-09')).totals.income).toBe('0.00');
    const b = await budget.month(userId, '2026-10', NOW);
    expect(b.global.spent).toBe('232.00');
  });

  it('abono extra: reduce plazo vs reduce cuota (dry_run), filas pagadas intactas', async () => {
    const term = (await loans.prepay(userId, loanId, { amount: 3000, date: '2026-11-20', mode: 'reduce_term', dry_run: true }, NOW)) as { schedule: { number: number; payment: string }[]; outstanding: string };
    expect(term.outstanding).toBe('3818.34');
    expect(term.schedule[0]).toMatchObject({ number: 3, payment: '1804.59' });
    expect(term.schedule.length).toBeLessThan(4);
    const pay = (await loans.prepay(userId, loanId, { amount: 3000, date: '2026-11-20', mode: 'reduce_payment', dry_run: true }, NOW)) as typeof term;
    const P = fixedPayment(new Prisma.Decimal('3818.34'), periodRate(24, 'monthly'), 4, true).toFixed(2);
    expect(pay.schedule.map((r) => r.number)).toEqual([3, 4, 5, 6]);
    expect(pay.schedule[0]!.payment).toBe(P);
    // dry_run no cambió nada.
    expect((await loans.detail(userId, loanId)).outstanding).toBe('6818.34');

    const before = await prisma.loanScheduleRow.findMany({ where: { loanId, paid: true }, orderBy: { number: 'asc' } });
    const d = await loans.prepay(userId, loanId, { amount: 3000, date: '2026-11-20', mode: 'reduce_payment' }, NOW);
    expect(d).toMatchObject({ outstanding: '3818.34', current_payment: P, payments_left: 4, last_due: '2027-03-15' });
    const after = await prisma.loanScheduleRow.findMany({ where: { loanId, paid: true }, orderBy: { number: 'asc' } });
    expect(after).toEqual(before);
    expect(await balance()).toBe((60000 - 2 * 1804.59 - 3000).toFixed(2));
    const t = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect([t.maxOccurrences, t.amount?.toFixed(2)]).toEqual([6, P]);
    // El abono no es gasto: noviembre solo tiene interés + IVA del pago 2.
    expect((await stats.month(userId, '2026-11')).totals.expense).toBe('195.52');
    expect(await status(loans.prepay(userId, loanId, { amount: 99999, date: '2026-11-20', mode: 'reduce_term' }, NOW))).toBe(400);
  });

  it('conciliación: registra la diferencia; con adopt el saldo del banco pasa a ser el pendiente (misma cuota)', async () => {
    const current = (await loans.detail(userId, loanId)).current_payment;
    let d = await loans.reconcile(userId, loanId, { bank_balance: 3900, date: '2026-11-20', adopt: false }, NOW);
    expect(d.outstanding).toBe('3818.34');
    expect(d.reconciliations[0]).toMatchObject({ bank_balance: '3900.00', app_balance: '3818.34', difference: '81.66', adopted: false });
    d = await loans.reconcile(userId, loanId, { bank_balance: 3900, date: '2026-11-20', adopt: true }, NOW);
    expect(d).toMatchObject({ outstanding: '3900.00', current_payment: current });
    expect(d.reconciliations[0]).toMatchObject({ adopted: true });
    expect(d.schedule.filter((r) => r.paid).map((r) => r.number)).toEqual([1, 2]);
  });

  it('Resumen: posición neta SIN préstamos; indicador de pendiente aparte', async () => {
    const s = await summary.getSnapshot(userId);
    expect(s.net_position).toBe(await balance());
    expect(s.loans).toEqual({ received_outstanding: '3900.00', receivable: '0.00' });
    expect((await loans.list(userId, NOW)).totals).toMatchObject({ outstanding: '3900.00', next_due: '2026-12-15' });
  });

  it('proyección: los pagos programados van como fijos con su término real', async () => {
    const d = await loans.detail(userId, loanId);
    const p = await projection.projection(userId, 6, NOW);
    const byMonth = new Map(d.schedule.filter((r) => !r.paid).map((r) => [r.due_date.slice(0, 7), r.payment]));
    expect(p.months.map((m) => [m.month, m.fixed])).toEqual(p.months.map((m) => [m.month, byMonth.get(m.month) ?? '0.00']));
  });

  it('feed (kind loan) y signo en la reconstrucción diaria', async () => {
    const f = await movements.list(userId, { kind: ['loan'] });
    expect(f.items.map((m) => [m.kind, m.flow]).sort()).toEqual([['loan', 'in'], ['loan', 'out'], ['loan', 'out'], ['loan', 'out']]);
    expect(signedAmount('loan_disbursement', new Prisma.Decimal(10)).toFixed(2)).toBe('10.00');
    expect(signedAmount('loan_payment', new Prisma.Decimal(10)).toFixed(2)).toBe('-10.00');
  });
});
