import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatsService } from '../stats/stats.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { PlansService } from '../plans/plans.service';
import { ProjectionService } from '../projection/projection.service';
import { SummaryService } from '../summary/summary.service';
import { MovementsService } from '../movements/movements.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { JobsService } from './jobs.service';
import { JobsExportService } from './jobs-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-1 — ingresos extra contra la BD de DESARROLLO con un usuario
// desechable `zz_jobs_*`. Casos calculados a mano (plan de la fase, paso 6):
// factura → ingreso 9 000; sin factura → 5 000; por cobrar 5 000; costos 1 500;
// sin doble conteo en la proyección; venta rápida repetida = un solo cobro.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_jobs_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-11-20');
const FACTURA = { subtotal: 10000, vat: 1600, isr_withheld: 1000, vat_withheld: 1066.67 }; // neto 9 533.33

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
const req = (path: string, body: unknown, key: string) => ({ method: 'POST', originalUrl: path, body, headers: { 'idempotency-key': key } });

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    return { status: e.getStatus(), code: (e.getResponse() as { code?: string }).code };
  }
  return { status: 0 };
}

(RUN ? describe : describe.skip)('Fase 11-1 — ingresos extra (BD de dev)', () => {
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
  const plans = new PlansService(prisma, notifications);
  const projection = new ProjectionService(prisma, stats, plans);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const idem = new IdempotencyService(prisma);
  const jobs = new JobsService(prisma, accounts);
  const exporter = new JobsExportService(jobs, config);
  let userId = '';
  let cashId = '';
  let facturaId = '';
  let simpleId = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const income = async (m: string) => (await stats.month(userId, m)).totals.income;
  const basis = async () => (await projection.projection(userId, 3, NOW)).basis;

  async function cleanup(id: string) {
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.jobPayment.deleteMany({ where: { userId: id } });
    await prisma.job.deleteMany({ where: { userId: id } });
    await prisma.scheduledNotification.deleteMany({ where: { userId: id } });
    await prisma.idempotencyKey.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina jobs', type: AccountType.cash, initial_balance: 50000 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId, type: 'deposit' } });
    for (const m of ['09', '10']) {
      await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 20000, description: 'nómina', transaction_date: `2026-${m}-01`, category: 'NOMINA' } as CreateDebitTransactionDto);
    }
  });
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('factura: neto 9 533.33 a la cuenta; ingreso 9 000.00 en Estadísticas; IVA neto 533.33 solo como dato', async () => {
    const basis0 = await basis();
    const nw0 = (await summary.getSnapshot(userId, NOW)).net_worth!.total;
    const oct0 = await income('2026-10');
    const j = await jobs.create(userId, {
      client_name: 'Despacho Uno', description: 'Sitio web', agreed_amount: 23200, invoiced: true, date: '2026-10-05',
      expected_payments: [{ due_date: '2026-10-15', amount: 11600 }, { due_date: '2027-01-15', amount: 11600 }],
    }, NOW);
    facturaId = j.id;
    expect(j).toMatchObject({ status: 'open', receivable: '23200.00', income_category: 'TRABAJO_INDEPENDIENTE', client: { name: 'Despacho Uno' } });
    // Por cobrar al registrar (sin cobros): suma al patrimonio total.
    expect(Number((await summary.getSnapshot(userId, NOW)).net_worth!.total) - Number(nw0)).toBeCloseTo(23200, 2);

    const before = await balance(cashId);
    const d = await jobs.addPayment(userId, j.id, { account_id: cashId, date: '2026-10-15', net_amount: 9533.33, breakdown: FACTURA }, undefined, NOW);
    expect(await balance(cashId)).toBe((Number(before) + 9533.33).toFixed(2));
    expect(d.payments[0]).toMatchObject({ net_amount: '9533.33', covered: '11600.00', vat_payable: '533.33', income: '9000.00', breakdown: { subtotal: '10000.00', vat: '1600.00', isr_withheld: '1000.00', vat_withheld: '1066.67' } });
    expect(d).toMatchObject({ status: 'open', covered: '11600.00', receivable: '11600.00', income: '9000.00', vat_payable: '533.33', received: '9533.33' });
    expect(d.expected_payments.map((e) => e.remaining)).toEqual(['0.00', '11600.00']);
    expect(Number(await income('2026-10')) - Number(oct0)).toBeCloseTo(9000, 2);
    const oct = await stats.month(userId, '2026-10');
    expect(oct.income_categories.find((r) => r.category === 'TRABAJO_INDEPENDIENTE')!.amount).toBe('9000.00');
    expect(oct.extra).toEqual({ amount: '9000.00', share: '31.03', by_kind: [{ key: 'service', amount: '9000.00', share: '100.00' }], by_origin: [{ key: '', amount: '9000.00', share: '100.00' }] }); // 9 000 / 29 000

    // Sin doble conteo: el cobro no entra al promedio; el esperado de enero sí, en su mes.
    const p = await projection.projection(userId, 3, NOW);
    expect(p.basis).toEqual(basis0);
    expect(p.months.map((m) => [m.month, m.job_collections])).toEqual([['2026-12', '0.00'], ['2027-01', '11600.00'], ['2027-02', '0.00']]);
    expect(p.months[1]!.income_by_category.find((r) => r.key === 'TRABAJO_INDEPENDIENTE')!.amount).toBe('11600.00');
  });

  it('el desglose debe cuadrar y solo aplica con factura; cubrir de más → 400 AMOUNT_EXCEEDS_PENDING; fecha futura → 400', async () => {
    expect(await rejection(jobs.addPayment(userId, facturaId, { account_id: cashId, date: '2026-11-01', net_amount: 9533.34, breakdown: FACTURA }, undefined, NOW))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(jobs.addPayment(userId, facturaId, { account_id: cashId, date: '2026-11-01', net_amount: 11600.01 }, undefined, NOW))).toMatchObject({ status: 400, code: 'AMOUNT_EXCEEDS_PENDING' });
    expect(await rejection(jobs.addPayment(userId, facturaId, { account_id: cashId, date: '2026-11-21', net_amount: 10 }, undefined, NOW))).toMatchObject({ status: 400 });
  });

  it('sin factura: cobro de 5 000 → ingreso 5 000; trabajo de 12 000 con cobro de 7 000 → por cobrar 5 000', async () => {
    const nov0 = await income('2026-11');
    const quick = await jobs.create(userId, { description: 'Reparación', agreed_amount: 5000, date: '2026-11-02' }, NOW);
    const q = await jobs.addPayment(userId, quick.id, { account_id: cashId, date: '2026-11-03', net_amount: 5000 }, undefined, NOW);
    expect(q).toMatchObject({ status: 'collected', income: '5000.00', receivable: '0.00' });
    expect(Number(await income('2026-11')) - Number(nov0)).toBeCloseTo(5000, 2);
    expect(await rejection(jobs.addPayment(userId, quick.id, { account_id: cashId, date: '2026-11-03', breakdown: { subtotal: 1, vat: 0 }, net_amount: 1 }, undefined, NOW))).toMatchObject({ status: 409, code: 'JOB_NOT_OPEN' });

    const j = await jobs.create(userId, {
      description: 'Consultoría', agreed_amount: 12000, date: '2026-10-01',
      expected_payments: [{ due_date: '2026-10-10', amount: 6000 }, { due_date: '2026-12-10', amount: 6000 }],
    }, NOW);
    simpleId = j.id;
    expect(await rejection(jobs.addPayment(userId, j.id, { account_id: cashId, date: '2026-11-05', net_amount: 7000, breakdown: FACTURA }, undefined, NOW))).toMatchObject({ status: 400 }); // sin factura
    const d = await jobs.addPayment(userId, j.id, { account_id: cashId, date: '2026-11-05', net_amount: 7000 }, undefined, NOW);
    expect(d).toMatchObject({ status: 'open', receivable: '5000.00', income: '7000.00' });
    expect(d.expected_payments.map((e) => e.remaining)).toEqual(['0.00', '5000.00']);
    const p = await projection.projection(userId, 3, NOW);
    expect(p.months[0]).toMatchObject({ month: '2026-12', job_collections: '5000.00' });
    // Por cobrar de trabajos aparte del de préstamos (factura 11 600 + 5 000).
    const s = await summary.getSnapshot(userId, NOW);
    expect(s.jobs).toEqual({ receivable: '16600.00', open_count: 2 });
    expect(s.net_worth!.jobs_receivable).toBe('16600.00');
    expect(s.loans!.receivable).toBe('0.00');
  });

  it('costos ligados de 1 500 → ganancia neta = ingresos − 1 500; solo un gasto se liga', async () => {
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 1000, description: 'material', transaction_date: '2026-11-06', category: 'HOGAR_SERVICIOS', job_id: simpleId } as CreateDebitTransactionDto);
    const e2 = await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 500, description: 'traslado', transaction_date: '2026-11-07' } as CreateDebitTransactionDto);
    await debitTx.update(userId, (e2 as { id: string }).id, { job_id: simpleId });
    const d = await jobs.detail(userId, simpleId, NOW);
    expect(d).toMatchObject({ costs: '1500.00', income: '7000.00', net_profit: '5500.00' });
    expect(d.cost_items.map((c) => c.amount)).toEqual(['500.00', '1000.00']);
    expect(await rejection(debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 1, description: 'x', transaction_date: '2026-11-07', job_id: simpleId } as CreateDebitTransactionDto))).toMatchObject({ status: 400 });
    const feed = await movements.list(userId, { kind: ['expense'] } as never);
    expect(feed.items.find((m) => m.description === 'material')!.job).toEqual({ id: simpleId, name: 'Consultoría' });
  });

  it('el depósito del cobro no se edita desde Débito (409 JOB_PAYMENT_LOCKED); borrar el cobro revierte el saldo y reabre el trabajo', async () => {
    const quick = (await jobs.list(userId, 'collected', NOW)).items.find((j) => j.description === 'Reparación')!;
    const row = await prisma.debitTransaction.findFirstOrThrow({ where: { userId, jobId: quick.id, jobPaymentId: { not: null } } });
    expect(await rejection(debitTx.update(userId, row.id, { amount: 1 }))).toMatchObject({ status: 409, code: 'JOB_PAYMENT_LOCKED' });
    expect(await rejection(debitTx.remove(userId, row.id))).toMatchObject({ status: 409, code: 'JOB_PAYMENT_LOCKED' });
    const feed = await movements.list(userId, { kind: ['income'] } as never);
    const m = feed.items.find((i) => i.job?.id === quick.id)!;
    expect(m).toMatchObject({ editable: false, lock_reason: 'Es el cobro de un trabajo: corrígelo desde Ingresos extra' });

    const before = await balance(cashId);
    const detail = await jobs.detail(userId, quick.id, NOW);
    const after = await jobs.removePayment(userId, quick.id, detail.payments[0]!.id, NOW);
    expect(after).toMatchObject({ status: 'open', receivable: '5000.00', payments: [] });
    expect(await balance(cashId)).toBe((Number(before) - 5000).toFixed(2));
    expect(await prisma.debitTransaction.count({ where: { jobId: quick.id } })).toBe(0);
  });

  it('venta rápida sin conexión repetida (misma Idempotency-Key) = un solo trabajo y un solo cobro', async () => {
    const body = { client_name: 'despacho uno', description: 'Logo', account_id: cashId, date: '2026-11-19', net_amount: 9533.33, invoiced: true, breakdown: FACTURA };
    const key = randomUUID();
    const run = () => idem.execute(userId, req('/api/jobs/quick-sale', body, key) as never, new FakeRes() as never, (scope) => jobs.quickSale(userId, body, scope, NOW));
    const a = await run();
    const b = await run();
    expect(b.id).toBe(a.id);
    expect(a).toMatchObject({ status: 'collected', agreed_amount: '11600.00', income: '9000.00', client: { name: 'Despacho Uno' } }); // cliente existente (sin distinguir mayúsculas)
    expect(await prisma.job.count({ where: { userId, description: 'Logo' } })).toBe(1);
    expect(await prisma.jobPayment.count({ where: { jobId: a.id } })).toBe(1);
    expect(await prisma.debitTransaction.count({ where: { jobId: a.id } })).toBe(1);
    const other = { ...body, net_amount: 1 };
    expect(await rejection(idem.execute(userId, req('/api/jobs/quick-sale', other, key) as never, new FakeRes() as never, (scope) => jobs.quickSale(userId, other, scope, NOW)))).toMatchObject({ status: 422 });
    expect((await stats.month(userId, '2026-11')).extra!.amount).toBe('16000.00'); // 7 000 + 9 000 (la reparación se borró)
  });

  it('cancelar guarda el no recuperado y no borra nada; los vencidos no se proyectan; borrar con movimientos → 409', async () => {
    const c = await jobs.create(userId, { description: 'Vencido', agreed_amount: 3000, date: '2026-11-01', expected_payments: [{ due_date: '2026-11-10', amount: 3000 }] }, NOW);
    expect(c.expected_payments[0]).toMatchObject({ overdue: true, remaining: '3000.00' });
    expect((await projection.projection(userId, 3, NOW)).months.map((m) => m.job_collections)).toEqual(['5000.00', '11600.00', '0.00']);
    const movs = await prisma.debitTransaction.count({ where: { userId } });
    const x = await jobs.cancel(userId, c.id, { note: 'no pagó' }, NOW);
    expect(x).toMatchObject({ status: 'cancelled', written_off: '3000.00', receivable: '0.00', note: 'no pagó' });
    expect(await prisma.debitTransaction.count({ where: { userId } })).toBe(movs);
    expect(await rejection(jobs.addPayment(userId, c.id, { account_id: cashId, date: '2026-11-20', net_amount: 10 }, undefined, NOW))).toMatchObject({ status: 409, code: 'JOB_NOT_OPEN' });
    expect(await rejection(jobs.remove(userId, simpleId))).toMatchObject({ status: 409, code: 'JOB_HAS_MOVEMENTS' });
    const client = (await jobs.clients(userId)).items.find((i) => i.name === 'Despacho Uno')!;
    expect(client).toMatchObject({ jobs_count: 2, open_count: 1, receivable: '11600.00' });
    expect(await rejection(jobs.removeClient(userId, client.id))).toMatchObject({ status: 409, code: 'CLIENT_HAS_JOBS' });
    const empty = await jobs.create(userId, { description: 'Borrable', agreed_amount: 10, date: '2026-11-20' }, NOW);
    await jobs.remove(userId, empty.id);
    expect(await prisma.job.count({ where: { id: empty.id } })).toBe(0);
  });

  it('editar: el acordado no baja de lo cobrado; con varios esperados exige ajustarlos; la fuente cambia la de sus cobros', async () => {
    expect(await rejection(jobs.update(userId, simpleId, { agreed_amount: 6999 }, NOW))).toMatchObject({ status: 400 });
    expect(await rejection(jobs.update(userId, simpleId, { agreed_amount: 13000 }, NOW))).toMatchObject({ status: 400 });
    const u = await jobs.update(userId, simpleId, { agreed_amount: 13000, income_category: 'VENTA', expected_payments: [{ due_date: '2026-10-10', amount: 7000 }, { due_date: '2026-12-10', amount: 6000 }] }, NOW);
    expect(u).toMatchObject({ receivable: '6000.00', income_category: 'VENTA' });
    const rows = await prisma.debitTransaction.findMany({ where: { jobId: simpleId, jobPaymentId: { not: null } }, select: { incomeCategory: true } });
    expect(rows.every((r) => r.incomeCategory === 'VENTA')).toBe(true);
    expect(await rejection(jobs.update(userId, facturaId, { invoiced: false }, NOW))).toMatchObject({ status: 400 }); // cobro con desglose
  });

  it('avisos: alerta del día y eventos locales de los cobros esperados con pendiente; paquete = endpoints; Excel', async () => {
    const due = await jobs.create(userId, { description: 'Hoy', agreed_amount: 800, date: '2026-11-15', expected_payments: [{ due_date: '2026-11-20', amount: 800 }] }, NOW);
    const alerts = (await jobs.dueAlerts(NOW)).filter((a) => a.userId === userId);
    expect(alerts.map((a) => a.key)).toEqual([due.expected_payments[0]!.id]);
    const ev = await jobs.scheduleEvents(userId, at('2026-11-20'), 30);
    expect(ev.map((e) => [e.date, e.target])).toEqual(
      expect.arrayContaining([['2026-11-20', { screen: 'job', id: due.id }], ['2026-12-10', { screen: 'job', id: simpleId }]]),
    );
    expect(ev.some((e) => e.date === '2027-01-15')).toBe(false); // fuera de los 30 días
    const sync = await jobs.syncSection(userId, NOW);
    expect(sync.list).toEqual(await jobs.list(userId, 'all', NOW));
    expect(sync.details[simpleId]).toEqual(await jobs.detail(userId, simpleId, NOW));
    const x = await exporter.exportAll(userId, {}, NOW);
    expect(x.filename).toBe('ingresos_extra.xlsx');
    expect(x.buffer.length).toBeGreaterThan(1000);
  });
});
