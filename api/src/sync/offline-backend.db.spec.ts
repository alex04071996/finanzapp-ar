import { InvestmentsService } from '../investments/investments.service';
import { PropertiesService } from '../properties/properties.service';
import { BrokersService } from '../brokers/brokers.service';
import { PriceProviderRegistry } from '../brokers/prices/price-provider';
import { LoansGivenService } from '../loans/loans-given.service';
import { LoansService } from '../loans/loans.service';
import { ProjectionService } from '../projection/projection.service';
import { PlansService } from '../plans/plans.service';
import { BudgetService } from '../budget/budget.service';
import { StatsService } from '../stats/stats.service';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, CycleStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { DebitOverviewService } from '../debit/overview/debit-overview.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { CreditOverviewService } from '../credit/overview/credit-overview.service';
import { MovementsService } from '../movements/movements.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import {
  IdempotencyService,
  REPLAYED_HEADER,
  cleanupIdempotencyKeys,
  type IdempotencyScope,
} from '../common/idempotency/idempotency.service';
import { addDays, civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { SyncController } from './sync.controller';
import { SYNC_WINDOW_DAYS, SyncService } from './sync.service';
import { SummaryService } from '../summary/summary.service';
import { NotificationsService, serializeNotification } from '../notifications/notifications.service';
import { NotificationType } from '@prisma/client';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { JobsService } from '../jobs/jobs.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import { PreferencesService } from '../preferences/preferences.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-1 — backend offline contra la BD de DESARROLLO con un usuario
// desechable `zz_idem_*` (se borra al final: comprueba también la cascada):
//  - idempotencia de los 4 registros (repetición, concurrencia, 422, rechazos
//    que no consumen la clave, limpieza de 30 días);
//  - códigos de rechazo estables en cada camino de error;
//  - el paquete de sync coincide con los endpoints individuales; ETag → 304.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_idem_';

class FakeRes {
  statusCode = 201;
  headers: Record<string, string> = {};
  ended = false;
  jsonBody: unknown;
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
  json(body: unknown) {
    this.jsonBody = body;
    return this;
  }
  end() {
    this.ended = true;
    return this;
  }
}

const req = (path: string, body: unknown, key?: string, method = 'POST') => ({
  method,
  originalUrl: path,
  body,
  headers: key === undefined ? {} : { 'idempotency-key': key },
});

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const r = e.getResponse() as { code?: string };
    return { status: e.getStatus(), code: r.code };
  }
  throw new Error('no lanzó');
}

(RUN ? describe : describe.skip)('Fase 6-1 — backend offline (BD de dev)', () => {
  jest.setTimeout(90_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const creditOverview = new CreditOverviewService(prisma, cycles);
  const debitOverview = new DebitOverviewService(prisma);
  const movements = new MovementsService(prisma);
  const config = new InstanceConfigService(prisma, new EventEmitter2());
  const idem = new IdempotencyService(prisma);
  const summary = new SummaryService(prisma, cycles);
  const notifications = new NotificationsService(prisma);
  const recurringOcc = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts); // Fase 8a-1
  const recurringTpl = new RecurringTemplatesService(prisma, notifications, recurringOcc);
  const budget = new BudgetService(prisma, new StatsService(prisma), notifications, config); // Fase 8a-2
  const plans = new PlansService(prisma, notifications); // Fase 8b-1
  const projection = new ProjectionService(prisma, new StatsService(prisma), plans); // Fase 8b-2
  const loans = new LoansService(prisma, accounts, recurringOcc, new LoansGivenService(prisma, accounts)); // Fase 9-1/9-2
  const sync = new SyncService(config, creditOverview, cards, debitOverview, movements, summary, notifications, recurringTpl, recurringOcc, budget, plans, projection, loans, new InvestmentsService(prisma, accounts), new PropertiesService(prisma, accounts, recurringOcc), new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma)), new JobsService(prisma, accounts), new PreferencesService(prisma)); // Fase 10a-1/10a-2/10b/11-1
  let userId = '';
  let accId = '';
  let acc2Id = '';
  let cardId = '';
  const today = dateStr(civilToday(new Date()));

  // Ejecuta un registro como lo hace el controlador (misma ruta, cuerpo y cabecera).
  const run = <T>(path: string, body: unknown, key: string | undefined, fn: (s?: IdempotencyScope) => Promise<T>) => {
    const res = new FakeRes();
    return idem.execute(userId, req(path, body, key), res as never, fn).then((out) => ({ out, res }));
  };
  const expense = (body: { amount: number; account_id?: string; description?: string }, key?: string) => {
    const dto = { type: 'expense' as const, account_id: body.account_id ?? accId, amount: body.amount, description: body.description ?? 'gasto', transaction_date: today };
    return run('/api/debit/transactions', dto, key, (s) => debitTx.create(userId, dto, s));
  };
  const keysOf = () => prisma.idempotencyKey.count({ where: { userId } });

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Principal', type: AccountType.cash, initial_balance: 1000 })).id;
    acc2Id = (await accounts.create(userId, { name: 'Ahorro', type: AccountType.cash, initial_balance: 0 })).id;
    cardId = (await cards.create(userId, { name: 'Tarjeta idem', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('misma clave dos veces → un solo registro y la misma respuesta (gasto, depósito, compra, pago, traspaso)', async () => {
    // Gasto.
    const k1 = randomUUID();
    const a = await expense({ amount: 10 }, k1);
    const b = await expense({ amount: 10 }, k1);
    expect(b.out).toEqual(JSON.parse(JSON.stringify(a.out)));
    expect(a.res.headers[REPLAYED_HEADER.toLowerCase()]).toBeUndefined();
    expect(b.res.headers[REPLAYED_HEADER.toLowerCase()]).toBe('true');
    expect(b.res.statusCode).toBe(201);
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'gasto' } })).toBe(1);

    // Depósito.
    const k2 = randomUUID();
    const dep = { type: 'deposit' as const, account_id: accId, amount: 5, description: 'depósito idem', transaction_date: today };
    await run('/api/debit/transactions', dep, k2, (s) => debitTx.create(userId, dep, s));
    await run('/api/debit/transactions', dep, k2, (s) => debitTx.create(userId, dep, s));
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'depósito idem' } })).toBe(1);

    // Compra con tarjeta.
    const k3 = randomUUID();
    const buy = { card_id: cardId, transaction_date: today, amount: 200, description: 'compra idem', is_installment: false, has_cashback: false };
    const c1 = await run('/api/credit/transactions', buy, k3, (s) => creditTx.create(userId, buy, s));
    const c2 = await run('/api/credit/transactions', buy, k3, (s) => creditTx.create(userId, buy, s));
    expect(c2.out).toEqual(JSON.parse(JSON.stringify(c1.out)));
    expect(await prisma.creditTransaction.count({ where: { userId, description: 'compra idem' } })).toBe(1);

    // Pago de tarjeta.
    const k4 = randomUUID();
    const pay = { amount_paid: 50, debit_account_id: accId };
    const path = `/api/credit/cards/${cardId}/payment`;
    const p1 = await run(path, pay, k4, (s) => cycles.registerPayment(userId, cardId, pay, s));
    const p2 = await run(path, pay, k4, (s) => cycles.registerPayment(userId, cardId, pay, s));
    expect(p2.out).toEqual(p1.out);
    expect(p1.out.deuda_total).toBe('150.00');
    expect(await prisma.debitTransaction.count({ where: { userId, type: 'credit_payment' } })).toBe(1);

    // Traspaso.
    const k5 = randomUUID();
    const tr = { from_account_id: accId, to_account_id: acc2Id, amount: 30, transaction_date: today };
    const t1 = await run('/api/debit/accounts/transfer', tr, k5, (s) => accounts.transfer(userId, tr, s));
    const t2 = await run('/api/debit/accounts/transfer', tr, k5, (s) => accounts.transfer(userId, tr, s));
    expect(t2.out).toEqual(t1.out);
    expect(await prisma.debitTransaction.count({ where: { userId, type: 'transfer_out' } })).toBe(1);

    // Saldo: 1000 − 10 + 5 − 50 − 30 (cada operación una sola vez).
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: accId } })).currentBalance.toFixed(2)).toBe('915.00');
    expect(await keysOf()).toBe(5);
  });

  it('peticiones simultáneas con la misma clave → un solo registro (las demás: repetición o 409 IDEMPOTENCY_IN_PROGRESS)', async () => {
    const key = randomUUID();
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => expense({ amount: 1, description: 'simultáneo' }, key)));
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'simultáneo' } })).toBe(1);
    expect(await prisma.idempotencyKey.count({ where: { userId, key } })).toBe(1);
    const fresh = results.filter((r) => r.status === 'fulfilled' && !r.value.res.headers['idempotent-replayed']);
    expect(fresh.length).toBe(1);
    for (const r of results) {
      if (r.status === 'rejected') {
        const e = r.reason as HttpException;
        expect(e.getStatus()).toBe(409);
        expect((e.getResponse() as { code: string }).code).toBe('IDEMPOTENCY_IN_PROGRESS');
      }
    }
  });

  it('misma clave con otro cuerpo u otra ruta → 422 IDEMPOTENCY_MISMATCH, sin operar', async () => {
    const key = randomUUID();
    await expense({ amount: 2, description: 'mismatch' }, key);
    expect(await rejection(expense({ amount: 3, description: 'mismatch' }, key))).toEqual({ status: 422, code: 'IDEMPOTENCY_MISMATCH' });
    const dep = { type: 'deposit' as const, account_id: accId, amount: 2, description: 'mismatch', transaction_date: today };
    expect(await rejection(run('/api/debit/accounts/transfer', dep, key, (s) => debitTx.create(userId, dep, s)))).toEqual({
      status: 422,
      code: 'IDEMPOTENCY_MISMATCH',
    });
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'mismatch' } })).toBe(1);
  });

  it('un rechazo no consume la clave: corregir y reenviar con la misma clave funciona; sin clave no se guarda nada; clave no UUID → 400', async () => {
    const key = randomUUID();
    expect(await rejection(expense({ amount: 999999, description: 'corregido' }, key))).toEqual({ status: 400, code: 'INSUFFICIENT_FUNDS' });
    expect(await prisma.idempotencyKey.count({ where: { userId, key } })).toBe(0);
    await expense({ amount: 4, description: 'corregido' }, key);
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'corregido' } })).toBe(1);

    const before = await keysOf();
    await expense({ amount: 1, description: 'sin clave' });
    expect(await keysOf()).toBe(before);
    expect(await rejection(expense({ amount: 1 }, 'no-es-uuid'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('códigos de rechazo estables en los 4 registros', async () => {
    const ghost = randomUUID();
    const exp = (account_id: string, amount = 1) => debitTx.create(userId, { type: 'expense', account_id, amount, description: 'x', transaction_date: today });
    const buy = (card_id: string) => creditTx.create(userId, { card_id, transaction_date: today, amount: 1, description: 'x', is_installment: false, has_cashback: false });
    const transfer = (from: string, to: string, date = today) => accounts.transfer(userId, { from_account_id: from, to_account_id: to, amount: 1, transaction_date: date });

    expect(await rejection(exp(ghost))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(exp(accId, 1e7))).toEqual({ status: 400, code: 'INSUFFICIENT_FUNDS' });
    expect(await rejection(debitTx.create(userId, { type: 'deposit', account_id: accId, amount: 1, description: 'x', transaction_date: '2026-02-31' }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(buy(ghost))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(transfer(accId, accId))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(transfer(accId, acc2Id, '2026-02-31'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' }); // antes 500
    expect(await rejection(transfer(ghost, acc2Id))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(transfer(accId, ghost))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(cycles.registerPayment(userId, ghost, { amount_paid: 1, debit_account_id: accId }))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(cycles.registerPayment(userId, cardId, { amount_paid: 1, debit_account_id: ghost }))).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await rejection(cycles.registerPayment(userId, cardId, { amount_paid: 1e6, debit_account_id: accId }))).toEqual({ status: 400, code: 'AMOUNT_EXCEEDS_DEBT' });
    expect(await rejection(cycles.registerPayment(userId, cardId, { amount_paid: 0, debit_account_id: accId }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });

    // Cuenta archivada (en gasto y en cualquiera de las dos del traspaso).
    await prisma.debitAccount.update({ where: { id: acc2Id }, data: { archivedAt: new Date() } });
    expect(await rejection(exp(acc2Id))).toEqual({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    expect(await rejection(transfer(accId, acc2Id))).toEqual({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    await prisma.debitAccount.update({ where: { id: acc2Id }, data: { archivedAt: null } });

    // Tarjeta archivada (compra y pago).
    await prisma.creditCard.update({ where: { id: cardId }, data: { archivedAt: new Date() } });
    expect(await rejection(buy(cardId))).toEqual({ status: 409, code: 'CARD_ARCHIVED' });
    expect(await rejection(cycles.registerPayment(userId, cardId, { amount_paid: 1, debit_account_id: accId }))).toEqual({ status: 409, code: 'CARD_ARCHIVED' });
    await prisma.creditCard.update({ where: { id: cardId }, data: { archivedAt: null } });

    // Sin ciclo abierto: compra 404 y pago 409 (con deuda en el ciclo cerrado), mismo código.
    const open = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: open.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 200 } });
    expect(await rejection(buy(cardId))).toEqual({ status: 404, code: 'NO_OPEN_CYCLE' });
    expect(await rejection(cycles.registerPayment(userId, cardId, { amount_paid: 1, debit_account_id: accId }))).toEqual({ status: 409, code: 'NO_OPEN_CYCLE' });
    await prisma.creditCycle.update({ where: { id: open.id }, data: { status: CycleStatus.open, closedAt: null, totalCharged: 0 } });
  });

  it('limpieza: borra las claves de más de 30 días y conserva las recientes', async () => {
    const old = await prisma.idempotencyKey.create({
      data: { userId, key: randomUUID(), endpoint: 'POST /x', requestHash: 'a'.repeat(64), responseStatus: 201, responseBody: {}, createdAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    const before = await keysOf();
    expect(await cleanupIdempotencyKeys(prisma)).toBeGreaterThanOrEqual(1);
    expect(await prisma.idempotencyKey.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await keysOf()).toBe(before - 1);
  });

  it('el paquete de sync coincide con los endpoints individuales (y la ventana es de 90 días)', async () => {
    // Un gasto fuera de la ventana no viaja en el paquete (sí está en el feed).
    const outside = dateStr(addDays(civilToday(new Date()), -SYNC_WINDOW_DAYS));
    await debitTx.create(userId, { type: 'expense', account_id: accId, amount: 1, description: 'fuera de ventana', transaction_date: outside });

    const b = await sync.bundle(userId);
    expect(b.window).toEqual({ from: dateStr(addDays(civilToday(new Date()), -(SYNC_WINDOW_DAYS - 1))), to: today });
    expect(b.as_of).toBe(today);
    expect(b.config).toEqual(await config.forUser(userId));
    expect(b.appearance).toEqual(await new PreferencesService(prisma).appearance(userId)); // Fase 12-2
    expect(b.credit).toEqual(await creditOverview.overview(userId, false));
    expect(b.debit).toEqual(await debitOverview.overview(userId, false));
    expect(b.current_cycles).toEqual([await cards.getCurrentCycle(userId, cardId)]);
    const feed = await sync.allMovements(userId, b.window);
    expect(b.movements).toEqual(feed);
    const page = await movements.list(userId, { from: b.window.from, to: b.window.to, limit: 100 });
    expect(b.movements).toEqual(page.items); // < 100: una página
    expect(b.movements.some((m) => m.description === 'fuera de ventana')).toBe(false);
    // Fase 6-3: Inicio completo y alertas (= GET /api/summary y GET /api/notifications).
    expect(b.summary).toEqual(await summary.getSnapshot(userId));
    const unread = await notifications.getUnread(userId);
    expect(b.alerts).toEqual({ count: unread.length, notifications: unread.map(serializeNotification), history: (await notifications.getHistory(userId)).map(serializeNotification) });
    // Fase 8a-1: plantillas y por confirmar (= GET /api/recurring/templates y /occurrences).
    expect(b.recurring).toEqual({ templates: await recurringTpl.list(userId), pending: await recurringOcc.pending(userId) });
    // Fase 8a-2: presupuesto del mes en curso (= GET /api/budget).
    expect(b.budget).toEqual(await budget.month(userId));
    // Fase 8b-1: metas y disponible sin comprometer (= GET /api/plans).
    expect(b.plans).toEqual(await plans.list(userId));
    // Fase 8b-2: proyección a 3 meses (= GET /api/projection?horizon=3).
    expect(b.projection).toEqual(await projection.projection(userId, 3));
    // Fase 9-1: préstamos (= GET /api/loans + detalle de cada uno).
    expect(b.loans).toEqual(await loans.syncSection(userId));
    // Overview con created_at (orden de alta sin conexión).
    expect(b.credit.items[0]!.created_at).toBe((await prisma.creditCard.findUniqueOrThrow({ where: { id: cardId } })).createdAt.toISOString());
    expect((await movements.list(userId, { limit: 100 })).items.some((m) => m.description === 'fuera de ventana')).toBe(true);
  });

  it('ETag: 200 con ETag → If-None-Match igual → 304 sin cuerpo; tras un movimiento cambia', async () => {
    const ctrl = new SyncController(sync);
    const user = { id: userId } as never;
    const r1 = new FakeRes();
    await ctrl.bundle(user, { headers: {} } as never, r1 as never);
    expect(r1.statusCode).toBe(200);
    const etag = r1.headers['etag']!;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);

    const r2 = new FakeRes();
    await ctrl.bundle(user, { headers: { 'if-none-match': etag } } as never, r2 as never);
    expect(r2.statusCode).toBe(304);
    expect(r2.ended).toBe(true);
    expect(r2.jsonBody).toBeUndefined();

    const r3 = new FakeRes();
    await ctrl.bundle(user, { headers: { 'if-none-match': `"otro", W/${etag}` } } as never, r3 as never);
    expect(r3.statusCode).toBe(304);

    await expense({ amount: 1, description: 'cambia etag' });
    const r4 = new FakeRes();
    await ctrl.bundle(user, { headers: { 'if-none-match': etag } } as never, r4 as never);
    expect(r4.statusCode).toBe(200);
    expect(r4.headers['etag']).not.toBe(etag);

    // Fase 6-3: una alerta nueva y luego leída también cambian el ETag.
    const etag2 = r4.headers['etag']!;
    const alert = await notifications.send({ userId, type: NotificationType.credit_payment_reminder, title: 'zz alerta', message: 'm' });
    const r5 = new FakeRes();
    await ctrl.bundle(user, { headers: { 'if-none-match': etag2 } } as never, r5 as never);
    expect(r5.statusCode).toBe(200);
    expect((r5.jsonBody as { alerts: { count: number } }).alerts.count).toBe(1);
    const etag3 = r5.headers['etag']!;
    await notifications.markRead(alert.id, userId);
    const r6 = new FakeRes();
    await ctrl.bundle(user, { headers: { 'if-none-match': etag3 } } as never, r6 as never);
    expect(r6.statusCode).toBe(200);
    expect(r6.headers['etag']).not.toBe(etag3);
  });

  it('borrar el usuario borra sus claves (cascada)', async () => {
    expect(await keysOf()).toBeGreaterThan(0);
    await prisma.monthlyPeriod.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.idempotencyKey.count({ where: { userId } })).toBe(0);
    userId = '';
  });
});
