import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatsService } from '../stats/stats.service';
import { BudgetService } from '../budget/budget.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { PlansService } from '../plans/plans.service';
import { ProjectionService } from '../projection/projection.service';
import { SummaryService } from '../summary/summary.service';
import { MovementsService } from '../movements/movements.service';
import { civilToday, dateOnly } from '../common/timezone';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { InvestmentsService } from './investments.service';
import { InvestmentsExportService } from './investments-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-1 — inversiones a plazo contra la BD de DESARROLLO con un usuario
// desechable `zz_term_*`: abrir no mueve la posición neta ni Estadísticas,
// presupuesto o Seguimiento mensual; el cierre con monto real (ganancia →
// "Rendimientos"; pérdida → sin gasto); reinversión en UNA operación; sin doble
// conteo en la proyección; 409 al registrar dos veces o borrar con movimientos.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_term_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-11-20');
const D = (v: string | number) => new Prisma.Decimal(v);

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Fase 10a-1 — inversiones a plazo (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const notifications = new NotificationsService(prisma);
  const stats = new StatsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const budget = new BudgetService(prisma, stats, notifications, config);
  const plans = new PlansService(prisma, notifications);
  const projection = new ProjectionService(prisma, stats, plans);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const inv = new InvestmentsService(prisma, accounts);
  const exporter = new InvestmentsExportService(inv, config);
  let userId = '';
  let cashId = '';
  let otherId = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const views = async () => {
    const [sep, oct, nov, b, p] = await Promise.all([
      stats.month(userId, '2026-09'),
      stats.month(userId, '2026-10'),
      stats.month(userId, '2026-11'),
      budget.month(userId, '2026-11', NOW),
      projection.projection(userId, 3, NOW),
    ]);
    return {
      stats: [sep, oct, nov].map((m) => [m.totals.expense, m.totals.income]),
      budget: b.global.spent,
      basis: p.basis,
    };
  };
  const base = { institution: 'Banco Plazo', type: 'AL_VENCIMIENTO' as const, annual_rate: 10, day_basis: 360 as const };

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina tp', type: AccountType.cash, initial_balance: 0 })).id;
    otherId = (await accounts.create(userId, { name: 'Ahorro tp', type: AccountType.cash, initial_balance: 0 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId } });
    await prisma.debitAccount.update({ where: { id: cashId }, data: { currentBalance: 0 } });
    for (const m of ['07', '08', '09', '10']) {
      await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 120000, description: 'nómina', transaction_date: `2026-${m}-01`, category: 'NOMINA' } as CreateDebitTransactionDto);
      await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 3000, description: 'súper', transaction_date: `2026-${m}-12`, category: 'SUPERMERCADO' } as CreateDebitTransactionDto);
    }
    // Foto del 1 de noviembre (sin inversiones: term_total NULL, como las históricas).
    // La foto del mes de NOW (las fechas de la prueba son fijas, en noviembre de 2026).
    const today = civilToday(NOW);
    const debit = await prisma.debitAccount.aggregate({ where: { userId }, _sum: { currentBalance: true } });
    await prisma.monthlySnapshot.create({ data: { userId, month: dateOnly(today.getUTCFullYear(), today.getUTCMonth(), 1), debitTotal: debit._sum.currentBalance!, netPosition: debit._sum.currentBalance!, creditDebtTotal: 0, source: 'auto' } });
  });
  async function cleanup(id: string) {
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.termInvestment.updateMany({ where: { userId: id }, data: { renewedFromId: null } });
    await prisma.termInvestment.deleteMany({ where: { userId: id } });
    await prisma.scheduledNotification.deleteMany({ where: { userId: id } });
    await prisma.monthlySnapshot.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('abrir: sale de la cuenta (no es gasto); baja la liquidez neta (10b) y sale en "movido a inversiones"; patrimonio, Estadísticas y presupuesto NO cambian', async () => {
    const before = await views();
    const s0 = await summary.getSnapshot(userId, NOW);
    const avail0 = (await plans.summary(userId)).available_uncommitted;
    const startBalance = await balance(cashId);
    const t = await inv.create(userId, { ...base, amount: 100000, start_date: '2026-11-02', maturity_date: '2026-11-30', source_account_id: cashId }, NOW);
    expect(t).toMatchObject({ status: 'active', amount: '100000.00', outflow_recorded: true, has_movements: true, overdue: false });
    expect(t.estimate).toMatchObject({ days_total: 28, gross_interest: '777.78', isr: '69.04', net_interest: '708.74' });
    expect(t.isr_rates_applied).toEqual([{ year: 2026, rate: '0.9000', assumed: false }]);
    expect(await balance(cashId)).toBe(D(startBalance).minus(100000).toFixed(2));
    const s1 = await summary.getSnapshot(userId, NOW);
    // Fase 10b: la liquidez neta (= net_position) ya no incluye el a plazo; el patrimonio total no cambia.
    expect(D(s1.net_position).minus(s0.net_position).toFixed(2)).toBe('-100000.00');
    expect(s1.net_worth!.total).toBe(s0.net_worth!.total);
    expect(s1.liquidity).toMatchObject({ available: D(s0.liquidity!.available).minus(100000).toFixed(2), term: '100000.00', non_financial: '0.00', net: s1.net_position });
    const g0 = s0.monthly_growth.current_month!;
    const g1 = s1.monthly_growth.current_month!;
    expect(D(g1.variation).minus(g0.variation).toFixed(2)).toBe('-100000.00');
    expect(D(g1.moved_to_investments!).minus(g0.moved_to_investments!).toFixed(2)).toBe('100000.00');
    expect(g1.savings_ex_interest).toBe(g0.savings_ex_interest); // moverlo a inversiones sigue siendo ahorro
    expect(D((await plans.summary(userId)).available_uncommitted).toFixed(2)).toBe(D(avail0).minus(100000).toFixed(2)); // solo débito
    expect(await views()).toEqual(before);
    const feed = await movements.list(userId, { kind: ['investment'] });
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]).toMatchObject({ kind: 'investment', flow: 'out', amount: '100000.00', editable: false, signed_amount: null });
  });

  it('vencimiento con ganancia: regresa el capital y la diferencia entra como Rendimientos (misma operación); presupuesto igual', async () => {
    const t = await inv.create(userId, { ...base, amount: 50000, start_date: '2026-10-01', maturity_date: '2026-10-29', source_account_id: cashId }, NOW);
    expect(t.overdue).toBe(true);
    const octBefore = await stats.month(userId, '2026-10');
    const budgetBefore = (await budget.month(userId, '2026-10', NOW)).global.spent;
    expect(await status(inv.settle(userId, t.id, { kind: 'withdrawal', date: '2026-10-29', received_amount: 50354.37 }, NOW))).toBe(400); // en el vencimiento no es retiro
    const done = await inv.settle(userId, t.id, { kind: 'maturity', date: '2026-10-29', received_amount: 50354.37, payout_account_id: otherId }, NOW);
    expect(done).toMatchObject({ status: 'matured', received_amount: '50354.37', result: '354.37', payout_account: { id: otherId } });
    const rows = await prisma.debitTransaction.findMany({ where: { termInvestmentId: t.id }, orderBy: { amount: 'desc' } });
    expect(rows.map((r) => [r.type, r.amount.toFixed(2)])).toEqual([['term_open', '50000.00'], ['term_close', '50000.00'], ['interest', '354.37']]);
    expect(rows[1]!.operationId).not.toBeNull();
    expect(rows[1]!.operationId).toBe(rows[2]!.operationId);
    expect(done.has_movements).toBe(true);
    const oct = await stats.month(userId, '2026-10');
    expect(D(oct.totals.income).minus(octBefore.totals.income).toFixed(2)).toBe('354.37');
    expect(oct.totals.expense).toBe(octBefore.totals.expense);
    expect((await budget.month(userId, '2026-10', NOW)).global.spent).toBe(budgetBefore);
    // Proyección: el promedio de rendimientos excluye el de la inversión (sin doble conteo).
    expect((await projection.projection(userId, 3, NOW)).basis.yields_avg).toBe('0.00');
    const op = (await movements.list(userId, { kind: ['investment'] })).items.find((m) => m.operation_id === rows[1]!.operationId)!;
    expect(op).toMatchObject({ flow: 'in', amount: '50354.37', category: null });
    expect(op.legs).toHaveLength(2);
    expect(await status(inv.settle(userId, t.id, { kind: 'maturity', date: '2026-10-29', received_amount: 1 }, NOW))).toBe(409);
    expect(await status(inv.remove(userId, t.id))).toBe(409);
  });

  it('retiro anticipado con pérdida: solo regresa lo recibido (sin gasto); la pérdida baja el patrimonio total', async () => {
    const t = await inv.create(userId, { ...base, institution: 'SOFIPO', annual_rate: 12, day_basis: 365, amount: 20000, start_date: '2026-10-05', maturity_date: '2026-12-05', source_account_id: cashId }, NOW);
    const before = await views();
    const s0 = await summary.getSnapshot(userId, NOW);
    expect(await status(inv.settle(userId, t.id, { kind: 'maturity', date: '2026-11-10', received_amount: 19800 }, NOW))).toBe(400); // antes del vencimiento
    const w = await inv.settle(userId, t.id, { kind: 'withdrawal', date: '2026-11-10', received_amount: 19800 }, NOW);
    expect(w).toMatchObject({ status: 'withdrawn', result: '-200.00' });
    const rows = await prisma.debitTransaction.findMany({ where: { termInvestmentId: t.id, NOT: { type: 'term_open' } } });
    expect(rows.map((r) => [r.type, r.amount.toFixed(2), r.operationId])).toEqual([['term_close', '19800.00', null]]);
    expect(await views()).toEqual(before);
    const s1 = await summary.getSnapshot(userId, NOW);
    expect(s1.net_worth!.total).toBe(D(s0.net_worth!.total).minus(200).toFixed(2));
    expect(s1.net_position).toBe(D(s0.net_position).plus(19800).toFixed(2)); // regresa a la liquidez
  });

  it('reinversión: cierre + apertura en UNA operación; capital + interés deja la cuenta igual', async () => {
    const t = await inv.create(userId, { ...base, amount: 30000, start_date: '2026-09-01', maturity_date: '2026-09-29', source_account_id: cashId }, NOW);
    const bal = await balance(cashId);
    const next = await inv.reinvest(userId, t.id, {
      kind: 'maturity', date: '2026-09-29', received_amount: 30212.62, mode: 'capital_interest',
      next: { institution: 'Banco Plazo', type: 'AL_VENCIMIENTO', annual_rate: 9.5, day_basis: 360, maturity_date: '2026-10-27' },
    }, NOW);
    expect(next).toMatchObject({ status: 'active', overdue: true, amount: '30212.62', renewed_from_id: t.id, start_date: '2026-09-29' }); // ya venció: por registrar
    expect(await balance(cashId)).toBe(bal);
    const old = await inv.detail(userId, t.id, NOW);
    expect(old).toMatchObject({ status: 'matured', renewed_to_id: next.id });
    const rows = await prisma.debitTransaction.findMany({ where: { termInvestmentId: { in: [t.id, next.id] }, transactionDate: dateOnly(2026, 8, 29) } });
    expect(new Set(rows.map((r) => r.operationId)).size).toBe(1);
    expect(rows.map((r) => r.type).sort()).toEqual(['interest', 'term_close', 'term_open']);
    const op = (await movements.list(userId, { kind: ['investment'] })).items.find((m) => m.operation_id === rows[0]!.operationId)!;
    expect(op).toMatchObject({ flow: 'out', amount: '30212.62' });
    // Solo capital: el interés queda en la cuenta.
    const bal2 = await balance(cashId);
    const n2 = await inv.reinvest(userId, next.id, {
      kind: 'maturity', date: '2026-10-27', received_amount: 30435.89, mode: 'capital',
      next: { institution: 'Banco Plazo', type: 'AL_VENCIMIENTO', annual_rate: 9, day_basis: 360, maturity_date: '2027-01-25' },
    }, NOW);
    expect(n2).toMatchObject({ status: 'active', amount: '30212.62' });
    expect(await balance(cashId)).toBe(D(bal2).plus('223.27').toFixed(2));
    expect(n2.isr_rates_applied.map((r) => r.year)).toEqual([2026, 2027]);
  });

  it('CETES a descuento, "ya invertida" (sin salida) se puede borrar; validaciones', async () => {
    const q = await inv.quote({ type: 'DESCUENTO', titles: 1000, face_value: 10, annual_rate: 7, day_basis: 360, start_date: '2026-11-05', maturity_date: '2026-12-03' }, NOW);
    expect(q).toMatchObject({ amount: '9945.85', suggested_price: '9945.85' });
    expect(q.estimate.gross_interest).toBe('54.15');
    const bal = await balance(otherId);
    const c = await inv.create(userId, { institution: 'Cetesdirecto', type: 'DESCUENTO', titles: 1000, face_value: 10, amount: 9945.85, annual_rate: 7, day_basis: 360, start_date: '2026-11-05', maturity_date: '2026-12-03', source_account_id: otherId, record_outflow: false }, NOW);
    expect(c).toMatchObject({ outflow_recorded: false, has_movements: false, titles: 1000, face_value: '10.0000' });
    expect(c.estimate.gross_interest).toBe('54.15');
    expect(await balance(otherId)).toBe(bal);
    const e = await inv.update(userId, c.id, { annual_rate: 7.1, note: 'subasta 47' }, NOW);
    expect(e).toMatchObject({ annual_rate: '7.1000', note: 'subasta 47', amount: '9945.85' });
    await inv.remove(userId, c.id);
    expect(await prisma.termInvestment.count({ where: { id: c.id } })).toBe(0);
    expect(await status(inv.create(userId, { institution: 'X', type: 'DESCUENTO', titles: 10, face_value: 10, amount: 100, annual_rate: 7, day_basis: 360, start_date: '2026-11-05', maturity_date: '2026-12-03', source_account_id: cashId }, NOW))).toBe(400); // VN total ≤ precio
    expect(await status(inv.create(userId, { ...base, amount: 100, start_date: '2026-11-25', maturity_date: '2026-12-25', source_account_id: cashId }, NOW))).toBe(400); // inicio futuro
    expect(await status(inv.create(userId, { ...base, amount: 100, start_date: '2026-11-05', maturity_date: '2026-11-05', source_account_id: cashId }, NOW))).toBe(400);
    expect(await status(inv.create(userId, { ...base, amount: 9e9, start_date: '2026-11-05', maturity_date: '2026-12-05', source_account_id: cashId }, NOW))).toBe(400); // fondos
  });

  it('editar el monto re-enruta la salida; proyección suma el vencimiento (neto al libre, capital al saldo)', async () => {
    const t = (await inv.list(userId, 'active', NOW)).items.find((i) => i.amount === '100000.00')!;
    const bal = await balance(cashId);
    const e = await inv.update(userId, t.id, { amount: 90000 }, NOW);
    expect(e.amount).toBe('90000.00');
    expect(await balance(cashId)).toBe(D(bal).plus(10000).toFixed(2));
    const rows = await prisma.debitTransaction.findMany({ where: { termInvestmentId: t.id } });
    expect(rows.map((r) => [r.type, r.amount.toFixed(2)])).toEqual([['term_open', '90000.00']]);
    const p = await projection.projection(userId, 3, NOW);
    expect(p.current).toMatchObject({ maturities_capital: '90000.00', maturities_interest: e.estimate.net_interest }); // vence en noviembre
    const dec = p.months.find((m) => m.month === '2027-01')!;
    expect(dec.maturities_capital).toBe('30212.62');
  });

  it('avisos: alerta una vez por inversión vencida; lista, paquete y Excel', async () => {
    const alerts = await inv.maturityAlerts(at('2026-11-30'));
    expect(alerts.filter((a) => a.userId === userId).map((a) => a.title)).toEqual(['Tu inversión en Banco Plazo vence hoy']);
    const list = await inv.list(userId, 'all', NOW);
    expect(list.totals.active_count).toBe(2);
    expect(list.items[0]!.status).toBe('active'); // activas primero
    const x = await exporter.exportList(userId);
    expect(x.filename).toBe('inversiones.xlsx');
    expect(x.buffer.length).toBeGreaterThan(1000);
  });
});
