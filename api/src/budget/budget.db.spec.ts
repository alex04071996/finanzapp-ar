import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { StatsService } from '../stats/stats.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import type { CreateRecurringTemplateDto } from '../recurring/dto/template.dto';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { BudgetService } from './budget.service';
import { baseLimitFor, buildLine, levelsReached, statusOf } from './budget-compute';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — presupuesto. Parte pura (límite vigente, estado, umbrales) y parte
// contra la BD de DESARROLLO con un usuario desechable `zz_bud_*` (cascada al
// final). El "hoy" se fija con `now` (octubre de 2026: mes pasado real, para
// poder compararlo con Estadísticas, que no acepta meses futuros).
// ─────────────────────────────────────────────────────────────────────────

const d = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

describe('Fase 8a-2 — cálculo puro', () => {
  it('límite base versionado: rige la versión más reciente ≤ mes; null = quitado desde ahí', () => {
    const v = [
      { key: 'SUPERMERCADO', fromMonth: '2026-09', amount: d(3000) },
      { key: 'SUPERMERCADO', fromMonth: '2026-11', amount: d(4000) },
      { key: 'SUPERMERCADO', fromMonth: '2027-01', amount: null },
    ];
    expect(baseLimitFor(v, 'SUPERMERCADO', '2026-08')).toBeNull();
    expect(baseLimitFor(v, 'SUPERMERCADO', '2026-10')!.toFixed(2)).toBe('3000.00');
    expect(baseLimitFor(v, 'SUPERMERCADO', '2026-12')!.toFixed(2)).toBe('4000.00');
    expect(baseLimitFor(v, 'SUPERMERCADO', '2027-03')).toBeNull();
    expect(baseLimitFor(v, 'GLOBAL', '2026-12')).toBeNull();
  });

  it('estado y umbrales sobre el gastado: 80 %, 100 % (sin rebasar) y rebasado', () => {
    expect(statusOf(d(79.99), d(100))).toBe('ok');
    expect(statusOf(d(80), d(100))).toBe('near');
    expect(statusOf(d(100), d(100))).toBe('reached');
    expect(statusOf(d(100.01), d(100))).toBe('over');
    expect(statusOf(d(500), null)).toBe('none');
    expect(levelsReached(d(79), d(100))).toEqual([]);
    expect(levelsReached(d(85), d(100))).toEqual(['p80']);
    expect(levelsReached(d(100), d(100))).toEqual(['p80', 'p100']);
    expect(levelsReached(d(130), d(100))).toEqual(['p80', 'p100', 'over']);
    const l = buildLine({ key: 'GLOBAL', limit: d(1000), source: 'base', base: d(1000), spent: d(850.5), committed: d(200), estimated: d(50) });
    expect(l).toMatchObject({ available: '149.50', pct_used: 85.1, pct_with_committed: 105.1, status: 'near', committed_estimated: '50.00' });
  });
});

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_bud_';
const at = (day: string) => new Date(`${day}T18:00:00Z`); // mediodía en UTC-6

(RUN ? describe : describe.skip)('Fase 8a-2 — presupuesto (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const notifications = new NotificationsService(prisma);
  const config = new InstanceConfigService(prisma, new EventEmitter2());
  const stats = new StatsService(prisma);
  const budget = new BudgetService(prisma, stats, notifications, config);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  let userId = '';
  let cashId = '';

  const expense = (amount: number, date: string, category?: string) =>
    debitTx.create(userId, { account_id: cashId, type: 'expense', amount, description: `g ${amount}`, transaction_date: date, category } as CreateDebitTransactionDto);
  const alerts = () =>
    prisma.scheduledNotification.findMany({ where: { userId, type: 'budget_threshold' }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo bud', type: AccountType.cash, initial_balance: 100000 })).id;
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('gastado = Estadísticas para el mismo mes y categoría (incluye Sin categoría en el global)', async () => {
    await expense(1200, '2026-09-05', 'SUPERMERCADO');
    await expense(300.5, '2026-09-18', 'SUPERMERCADO');
    await expense(450, '2026-09-20', 'TRANSPORTE');
    await expense(99.99, '2026-09-21'); // sin categoría
    await budget.updateLimits(userId, [{ key: 'SUPERMERCADO', amount: 2000 }, { key: 'GLOBAL', amount: 5000 }], at('2026-09-01'));
    const b = await budget.month(userId, '2026-09', at('2026-10-15'));
    const s = await stats.month(userId, '2026-09');
    const statsOf = (k: string) => s.categories.find((c) => c.category === k)?.amount ?? '0.00';
    expect(b.categories.find((c) => c.key === 'SUPERMERCADO')!.spent).toBe(statsOf('SUPERMERCADO'));
    expect(b.unlimited.find((u) => u.key === 'TRANSPORTE')!.spent).toBe(statsOf('TRANSPORTE'));
    expect(b.unlimited.find((u) => u.key === 'NONE')!.spent).toBe(statsOf('NONE'));
    expect(b.global.spent).toBe(s.totals.expense);
    expect(b.global).toMatchObject({ spent: '2050.49', limit: '5000.00', status: 'ok' });
    expect(b.editable).toBe(false); // mes pasado
    expect(b.committed_items).toEqual([]); // mes pasado: nada por delante
  });

  it('límite base versionado: cambiarlo en octubre no altera septiembre; un ajuste de un mes no afecta a los demás', async () => {
    await budget.updateLimits(userId, [{ key: 'SUPERMERCADO', amount: 2500 }], at('2026-10-02'));
    expect((await budget.month(userId, '2026-09', at('2026-10-15'))).categories[0]!.limit).toBe('2000.00');
    expect((await budget.month(userId, '2026-10', at('2026-10-15'))).categories[0]).toMatchObject({ limit: '2500.00', limit_source: 'base' });
    await budget.updateMonth(userId, '2026-12', [{ key: 'SUPERMERCADO', amount: 6000 }], at('2026-10-15'));
    const dec = await budget.month(userId, '2026-12', at('2026-10-15'));
    expect(dec.categories[0]).toMatchObject({ limit: '6000.00', limit_source: 'month', base_limit: '2500.00' });
    expect((await budget.month(userId, '2026-11', at('2026-10-15'))).categories[0]!.limit).toBe('2500.00');
    expect((await budget.month(userId, '2027-01', at('2026-10-15'))).categories[0]!.limit).toBe('2500.00');
    // Volver al base y meses pasados no ajustables.
    await budget.updateMonth(userId, '2026-12', [{ key: 'SUPERMERCADO', amount: null }], at('2026-10-15'));
    expect((await budget.month(userId, '2026-12', at('2026-10-15'))).categories[0]!.limit_source).toBe('base');
    await expect(budget.updateMonth(userId, '2026-09', [{ key: 'SUPERMERCADO', amount: 1 }], at('2026-10-15'))).rejects.toMatchObject({ status: 400 });
    await expect(budget.updateLimits(userId, [{ key: 'NONE', amount: 1 }], at('2026-10-15'))).rejects.toMatchObject({ status: 400 });
  });

  it('comprometido: fijo, variable estimado (promedio de 6) y variable sin historial (no suma, se indica)', async () => {
    const base = { kind: 'debit_expense', account_id: cashId, frequency: 'monthly', end_type: 'none', mode: 'confirm' } as const;
    const renta = await tpl.create(userId, { ...base, description: 'Renta', amount: 7000, category: 'HOGAR_SERVICIOS', start_date: '2026-08-28' } as CreateRecurringTemplateDto, at('2026-08-01'));
    const luz = await tpl.create(userId, { ...base, description: 'Luz', amount: null, category: 'HOGAR_SERVICIOS', start_date: '2026-08-25' } as CreateRecurringTemplateDto, at('2026-08-01'));
    await tpl.create(userId, { ...base, description: 'Agua', amount: null, category: 'OTROS', start_date: '2026-10-29' } as CreateRecurringTemplateDto, at('2026-10-01'));
    await occ.generateForUser(userId, at('2026-09-26'));
    await occ.confirm(userId, luz.id, '2026-08-25', { amount: 400 }, undefined, at('2026-09-26'));
    await occ.confirm(userId, luz.id, '2026-09-25', { amount: 500.01 }, undefined, at('2026-09-26'));
    await occ.confirm(userId, renta.id, '2026-08-28', {}, undefined, at('2026-09-26'));
    // Hoy 2026-10-15: renta 28-oct (fijo), luz 25-oct (estimado 450.01), agua 29-oct (sin historial),
    // renta 28-sep por confirmar (vencida, del mes anterior: no cuenta en octubre).
    const b = await budget.month(userId, '2026-10', at('2026-10-15'));
    const items = b.committed_items.map((i) => [i.description, i.date, i.amount, i.estimated]);
    expect(items).toEqual([
      ['Luz', '2026-10-25', '450.01', true],
      ['Renta', '2026-10-28', '7000.00', false],
      ['Agua', '2026-10-29', null, true],
    ]);
    expect(b.unestimated.map((u) => u.description)).toEqual(['Agua']);
    expect(b.unlimited.find((u) => u.key === 'HOGAR_SERVICIOS')!.committed).toBe('7450.01');
    expect(b.global).toMatchObject({ committed: '7450.01', committed_estimated: '450.01' });
    // Una vencida del mes en curso, por confirmar, sí cuenta: 2026-11-10 → renta 28-oct pendiente no; renta/ luz de nov por delante.
    const nov = await budget.month(userId, '2026-11', at('2026-10-15'));
    expect(nov.committed_items.map((i) => i.description)).toEqual(['Luz', 'Renta', 'Agua']);
  });

  it('umbrales: una alerta por nivel y mes; salto múltiple → una sola; editar o borrar recalcula', async () => {
    await prisma.scheduledNotification.deleteMany({ where: { userId } });
    await budget.updateLimits(userId, [{ key: 'TRANSPORTE', amount: 1000 }, { key: 'GLOBAL', amount: null }], at('2026-10-03'));
    const now = at('2026-10-20');
    const t1 = await expense(500, '2026-10-05', 'TRANSPORTE');
    expect(await budget.evaluateAlerts(userId, now)).toEqual([]); // 50 %
    const t2 = await expense(320, '2026-10-06', 'TRANSPORTE');
    expect(await budget.evaluateAlerts(userId, now)).toEqual([{ key: 'TRANSPORTE', level: 'p80' }]); // 82 %
    expect(await budget.evaluateAlerts(userId, now)).toEqual([]); // ya avisado
    // Editar el gasto 500 → 900: 122 % salta 100 % y rebasado → UNA alerta ("over").
    await debitTx.update(userId, (t1 as { id: string }).id, { amount: 900 });
    expect((await budget.month(userId, '2026-10', now)).categories.find((c) => c.key === 'TRANSPORTE')).toMatchObject({ spent: '1220.00', status: 'over' });
    expect(await budget.evaluateAlerts(userId, now)).toEqual([{ key: 'TRANSPORTE', level: 'over' }]);
    // Borrar baja el gastado; volver a subir no repite avisos del mes.
    await debitTx.remove(userId, (t2 as { id: string }).id);
    expect((await budget.month(userId, '2026-10', now)).categories.find((c) => c.key === 'TRANSPORTE')!.spent).toBe('900.00');
    await expense(400, '2026-10-07', 'TRANSPORTE');
    expect(await budget.evaluateAlerts(userId, now)).toEqual([]);
    const a = await alerts();
    expect(a.map((n) => n.title)).toEqual(['Presupuesto: Transporte al 82 %', 'Presupuesto rebasado: Transporte']);
    expect(a[1]!.message).toContain('rebasado por');
    expect(a[1]).toMatchObject({ referenceType: 'budget', referenceId: 'TRANSPORTE' });
    // El mes siguiente vuelve a avisar.
    await expense(950, '2026-11-02', 'TRANSPORTE');
    expect(await budget.evaluateAlerts(userId, at('2026-11-03'))).toEqual([{ key: 'TRANSPORTE', level: 'p80' }]);
  });
});
