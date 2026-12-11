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
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { StatsService } from '../stats/stats.service';
import { BudgetService } from '../budget/budget.service';
import { MovementsService } from '../movements/movements.service';
import { SummaryService } from '../summary/summary.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import type { CreateRecurringTemplateDto } from '../recurring/dto/template.dto';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { PlansService } from './plans.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — metas contra la BD de DESARROLLO con un usuario desechable
// `zz_plan_*` (cascada al final). "Hoy" = 2026-10-20 (parámetro `now`).
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_plan_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-10-20');

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const r = e.getResponse() as { code?: string };
    return { status: e.getStatus(), code: typeof r === 'object' ? r.code : undefined };
  }
  throw new Error('no lanzó');
}

(RUN ? describe : describe.skip)('Fase 8b-1 — metas (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const cycles = new CyclesService(prisma, accounts);
  const notifications = new NotificationsService(prisma);
  const config = new InstanceConfigService(prisma, new EventEmitter2());
  const stats = new StatsService(prisma);
  const budget = new BudgetService(prisma, stats, notifications, config);
  const movements = new MovementsService(prisma);
  const summary = new SummaryService(prisma, cycles);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  const plans = new PlansService(prisma, notifications);
  let userId = '';
  let cashId = '';

  const fingerprint = async () => ({
    balances: (await prisma.debitAccount.findMany({ where: { userId }, orderBy: { id: 'asc' } })).map((a) => a.currentBalance.toFixed(2)),
    stats: await stats.month(userId, '2026-10'),
    budget: await budget.month(userId, '2026-10', NOW),
    feed: (await movements.list(userId, { from: '2026-10-01', to: '2026-10-31', limit: 100 })).items.map((m) => m.id),
    debitTx: await prisma.debitTransaction.count({ where: { userId } }),
    creditTx: await prisma.creditTransaction.count({ where: { userId } }),
  });

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo plan', type: AccountType.cash, initial_balance: 20000 })).id;
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 500, description: 'súper', transaction_date: '2026-10-05', category: 'SUPERMERCADO' } as CreateDebitTransactionDto);
    await budget.updateLimits(userId, [{ key: 'GLOBAL', amount: 10000 }], at('2026-10-01'));
  });
  afterAll(async () => {
    if (userId) {
      await prisma.recurringTemplate.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it('aportaciones y retiros: cambian el avance pero NO saldos, presupuesto, Estadísticas ni el feed', async () => {
    const before = await fingerprint();
    const viaje = await plans.create(userId, { kind: 'saving', name: 'Viaje', target_amount: 12000, target_date: '2027-04-30' }, NOW);
    await plans.contribute(userId, viaje.id, { amount: 3000, date: '2026-10-10', note: 'inicio' }, NOW);
    const d = await plans.contribute(userId, viaje.id, { amount: -500, date: '2026-10-15' }, NOW);
    expect(d).toMatchObject({ saved: '2500.00', remaining: '9500.00', pct: 20.8, contributions_count: 2 });
    // oct → abr = 6 meses; quincenas 31-oct … 30-abr = 13.
    expect(d.suggestion).toMatchObject({ pace: 'on_track', months_left: 6, monthly: '1583.34', fortnights_left: 13, fortnightly: '730.77' });
    expect(await fingerprint()).toEqual(before);
    // Un retiro no deja el avance negativo; la fecha no puede ser futura.
    expect(await rejection(plans.contribute(userId, viaje.id, { amount: -2600, date: '2026-10-16' }, NOW))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(plans.contribute(userId, viaje.id, { amount: 10, date: '2026-10-21' }, NOW))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('disponible sin comprometer = saldo de débito del Resumen − apartado de los activos; aviso si se aparta de más', async () => {
    const list = await plans.list(userId, NOW);
    const snap = await summary.getSnapshot(userId);
    expect(list.summary.debit_balance).toBe(snap.debit.total_all_accounts);
    expect(list.summary).toMatchObject({ debit_balance: '19500.00', reserved: '2500.00', available_uncommitted: '17000.00', overcommitted: false });
    const casa = await plans.create(userId, { kind: 'saving', name: 'Enganche', target_amount: 50000 }, NOW);
    await plans.contribute(userId, casa.id, { amount: 18000, date: '2026-10-18' }, NOW);
    const over = await plans.list(userId, NOW);
    expect(over.summary).toMatchObject({ reserved: '20500.00', available_uncommitted: '-1000.00', overcommitted: true });
    // Sin fecha: sin sugerencia (y sin ritmo de meses previos).
    expect(over.items.find((p) => p.name === 'Enganche')!.suggestion).toMatchObject({ pace: 'no_date', monthly: null, estimated_month: null });
    // Con aportaciones no se borra (se cancela); cancelar libera el apartado.
    expect(await rejection(plans.remove(userId, casa.id))).toEqual({ status: 409, code: 'PLAN_HAS_CONTRIBUTIONS' });
    await plans.cancel(userId, casa.id, NOW);
    expect((await plans.list(userId, NOW)).summary).toMatchObject({ reserved: '2500.00', overcommitted: false });
  });

  it('cerrar una compra la vincula al movimiento real y libera su apartado; prioridad manual', async () => {
    const tv = await plans.create(userId, { kind: 'purchase', name: 'Pantalla', target_amount: 9000, target_date: '2026-12-15' }, NOW);
    const sofa = await plans.create(userId, { kind: 'purchase', name: 'Sofá', target_amount: 6000 }, NOW);
    await plans.contribute(userId, tv.id, { amount: 4000, date: '2026-10-19' }, NOW);
    expect((await plans.detail(userId, tv.id, NOW)).purchase_options.find((o) => o.installments === 12)!.monthly).toBe('750.00');
    const reordered = await plans.reorder(userId, [sofa.id, tv.id], NOW);
    expect(reordered.items.filter((p) => p.status === 'active').map((p) => p.name)).toEqual(['Sofá', 'Pantalla', 'Viaje']);
    expect((await plans.list(userId, NOW)).summary.reserved).toBe('6500.00');
    const buy = (await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 8999, description: 'Pantalla 55"', transaction_date: '2026-10-20', category: 'TECNOLOGIA' } as CreateDebitTransactionDto)) as { id: string };
    const done = await plans.complete(userId, tv.id, { source: 'debit', id: buy.id }, NOW);
    expect(done).toMatchObject({ status: 'done', movement: { source: 'debit', id: buy.id, amount: '8999.00', description: 'Pantalla 55"' } });
    expect((await plans.list(userId, NOW)).summary.reserved).toBe('2500.00'); // liberado
    // Borrar el movimiento deja el plan cerrado sin vínculo (SET NULL).
    await debitTx.remove(userId, buy.id);
    expect((await plans.detail(userId, tv.id, NOW)).movement).toBeNull();
  });

  it('plantilla "aportación a meta": confirmar y automático crean APORTACIONES, no movimientos; fuera del comprometido; se pausa al cerrar', async () => {
    const fondo = await plans.create(userId, { kind: 'saving', name: 'Fondo', target_amount: 30000 }, at('2026-09-01'));
    const base = { kind: 'plan_contribution', plan_id: fondo.id, frequency: 'monthly', end_type: 'none', description: 'Aportación fondo' } as const;
    // Validación: sin cuenta ni categoría.
    expect(await rejection(tpl.create(userId, { ...base, amount: 1000, mode: 'confirm', start_date: '2026-10-25', account_id: cashId } as CreateRecurringTemplateDto, at('2026-10-01')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    const manual = await tpl.create(userId, { ...base, amount: 1000, mode: 'confirm', start_date: '2026-10-25' } as CreateRecurringTemplateDto, at('2026-10-01'));
    const auto = await tpl.create(userId, { ...base, description: 'Auto fondo', amount: 250, mode: 'auto', start_date: '2026-10-22' } as CreateRecurringTemplateDto, at('2026-10-01'));
    expect(manual.plan).toEqual({ id: fondo.id, name: 'Fondo', archived: false });
    const before = await fingerprint();
    const budgetBefore = await budget.month(userId, '2026-10', at('2026-10-21'));
    expect(budgetBefore.committed_items).toEqual([]); // el comprometido solo toma gastos y compras
    await occ.generateForUser(userId, at('2026-10-25')); // 22-oct automático
    const r = await occ.confirm(userId, manual.id, '2026-10-25', { amount: 1200 }, undefined, at('2026-10-25'));
    expect(r.occurrence).toMatchObject({ status: 'confirmada', movement: null });
    expect(r.occurrence.contribution_id).toBeTruthy();
    const d = await plans.detail(userId, fondo.id, at('2026-10-25'));
    expect(d.saved).toBe('1450.00');
    expect(d.contributions.map((c) => [c.amount, Boolean(c.recurring)])).toEqual([['1200.00', true], ['250.00', true]]);
    const after = await fingerprint();
    expect(after).toEqual(before); // ningún movimiento, saldo, gasto ni Estadística
    // La aportación de una recurrente no se deshace a mano; repetir la confirmación → 409.
    expect(await rejection(plans.removeContribution(userId, fondo.id, d.contributions[0]!.id, at('2026-10-25')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(occ.confirm(userId, manual.id, '2026-10-25', {}, undefined, at('2026-10-25')))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });
    // Cumplir la meta pausa sus aportaciones recurrentes (con alerta).
    await plans.complete(userId, fondo.id, null, at('2026-10-26'));
    const paused = await prisma.recurringTemplate.findMany({ where: { planId: fondo.id }, orderBy: { description: 'asc' } });
    expect(paused.map((t) => [t.status, t.pausedReason])).toEqual([
      ['paused', '"Fondo" ya está cumplida'],
      ['paused', '"Fondo" ya está cumplida'],
    ]);
    expect(await prisma.scheduledNotification.count({ where: { userId, type: 'recurring_paused', referenceId: fondo.id } })).toBe(1);
    expect(auto.mode).toBe('auto');
  });
});
