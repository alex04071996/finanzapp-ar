import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, PeriodStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { StatsService } from '../stats/stats.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { MovementsService } from '../movements/movements.service';
import { MovementCategoriesService } from '../movements/movement-categories.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import type { CreateDebitTransactionDto } from '../debit/transactions/dto/create-transaction.dto';
import { JobsService } from './jobs.service';
import { JobsExportService } from './jobs-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 11-2 — venta de artículos (simple, sin inventario) contra la BD de
// DESARROLLO con un usuario desechable `zz_jobkind_*`. Casos del plan:
// los existentes quedan como "servicio"; artículo por 800 desde Mercado Libre →
// ingreso 800 con su origen; ligar un gasto EXISTENTE de 500 → ganancia 300 sin
// duplicar el gasto; cancelar no borra; venta sin conexión repetida = un registro.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_jobkind_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-11-20');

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

(RUN ? describe : describe.skip)('Fase 11-2 — venta de artículos (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const stats = new StatsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const movements = new MovementsService(prisma);
  const categories = new MovementCategoriesService(prisma, movements);
  const idem = new IdempotencyService(prisma);
  const jobs = new JobsService(prisma, accounts);
  const exporter = new JobsExportService(jobs, config);
  let userId = '';
  let cashId = '';
  let saleId = '';
  let expenseId = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const quick = (body: object, key: string = randomUUID()) =>
    idem.execute(userId, req('/api/jobs/quick-sale', body, key) as never, new FakeRes() as never, (scope) => jobs.quickSale(userId, body as never, scope, NOW));

  async function cleanup(id: string) {
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.jobPayment.deleteMany({ where: { userId: id } });
    await prisma.job.deleteMany({ where: { userId: id } });
    await prisma.idempotencyKey.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo ventas', type: AccountType.cash, initial_balance: 10000 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId, type: 'deposit' } });
    // La mercancía se compró ANTES (gasto normal), en un mes que luego se cerró.
    const e = await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 500, description: 'Audífonos para revender', transaction_date: '2026-09-15', category: 'TECNOLOGIA' } as CreateDebitTransactionDto);
    expenseId = (e as { id: string }).id;
    await prisma.monthlyPeriod.create({ data: { userId, periodMonth: 9, periodYear: 2026, startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-09-30T00:00:00Z'), status: PeriodStatus.closed, closedAt: NOW } });
  });
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('los trabajos sin tipo (anteriores a la 11-2 o del APK 1.19.0) quedan como "servicio" sin origen', async () => {
    const raw = await prisma.job.create({ data: { userId, description: 'Trabajo viejo', agreedAmount: 100, date: new Date('2026-08-01T00:00:00Z'), expectedPayments: { create: [{ dueDate: new Date('2026-08-01T00:00:00Z'), amount: 100 }] } } });
    expect(raw).toMatchObject({ kind: 'service', origin: null });
    const old = await quick({ description: 'Reparación', account_id: cashId, date: '2026-11-10', net_amount: 300 }); // cuerpo del APK 1.19.0
    expect(old).toMatchObject({ kind: 'service', origin: null, income_category: 'TRABAJO_INDEPENDIENTE', status: 'collected' });
    expect(old.payments[0]!.description).toBe('Venta de servicio: Reparación');
  });

  it('artículo por 800 desde Mercado Libre → ingreso 800 con su origen (fuente Venta); el origen se reutiliza', async () => {
    const before = await balance(cashId);
    const s = await quick({ description: 'Audífonos', kind: 'item', origin: '  Mercado   Libre ', account_id: cashId, date: '2026-11-12', net_amount: 800 });
    saleId = s.id;
    expect(s).toMatchObject({ kind: 'item', origin: 'Mercado Libre', income_category: 'VENTA', status: 'collected', income: '800.00', net_profit: '800.00' });
    expect(s.payments[0]!.description).toBe('Venta: Audífonos');
    expect(await balance(cashId)).toBe((Number(before) + 800).toFixed(2));
    const again = await quick({ description: 'Funda', kind: 'item', origin: 'mercado libre', account_id: cashId, date: '2026-11-13', net_amount: 150 });
    expect(again.origin).toBe('Mercado Libre'); // misma forma ya escrita
    await quick({ description: 'Mesa', kind: 'item', origin: 'Facebook', account_id: cashId, date: '2026-11-14', net_amount: 1000 });
    expect((await jobs.list(userId, 'all', NOW)).origins).toEqual(['Facebook', 'Mercado Libre']);
  });

  it('ligar un gasto EXISTENTE de 500 (periodo cerrado) → ganancia neta 300; el gasto no se duplica ni mueve saldos', async () => {
    const bal = await balance(cashId);
    const sep = (await stats.month(userId, '2026-09')).totals.expense;
    expect(await rejection(debitTx.update(userId, expenseId, { job_id: saleId }))).toMatchObject({ status: 403 }); // editar: periodo cerrado
    const r = await categories.linkJob(userId, 'debit', expenseId, saleId);
    expect(r).toMatchObject({ source: 'debit', job: { id: saleId, kind: 'item' }, rows_updated: 1 });
    const d = await jobs.detail(userId, saleId, NOW);
    expect(d).toMatchObject({ income: '800.00', costs: '500.00', net_profit: '300.00' });
    expect(d.cost_items).toHaveLength(1);
    expect(await balance(cashId)).toBe(bal);
    expect((await stats.month(userId, '2026-09')).totals.expense).toBe(sep); // sigue siendo UN gasto de 500
    expect(await prisma.debitTransaction.count({ where: { userId, type: 'expense' } })).toBe(1);
    const feed = await movements.list(userId, { kind: ['expense'] } as never);
    expect(feed.items.find((i) => i.id === expenseId)!.job).toMatchObject({ id: saleId });
    // Desligar y volver a ligar; un depósito no es costo.
    await categories.linkJob(userId, 'debit', expenseId, null);
    expect((await jobs.detail(userId, saleId, NOW)).net_profit).toBe('800.00');
    await categories.linkJob(userId, 'debit', expenseId, saleId);
    const dep = await prisma.debitTransaction.findFirstOrThrow({ where: { userId, type: 'deposit' } });
    expect(await rejection(categories.linkJob(userId, 'debit', dep.id, saleId))).toMatchObject({ status: 400 });
    expect(await rejection(categories.linkJob(userId, 'debit', expenseId, randomUUID()))).toMatchObject({ status: 404 });
  });

  it('Estadísticas: el ingreso extra por tipo y por origen suma el total (sin trabajo y sin origen aparte)', async () => {
    await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 200, description: 'Venta de garage', transaction_date: '2026-11-15', category: 'VENTA' } as CreateDebitTransactionDto);
    const nov = await stats.month(userId, '2026-11');
    expect(nov.extra).toMatchObject({ amount: '2450.00' }); // 300 + 800 + 150 + 1 000 + 200
    expect(nov.extra!.by_kind).toEqual([
      { key: 'item', amount: '1950.00', share: '79.59' },
      { key: 'service', amount: '300.00', share: '12.24' },
      { key: null, amount: '200.00', share: '8.16' },
    ]);
    expect(nov.extra!.by_origin).toEqual([
      { key: 'Facebook', amount: '1000.00', share: '40.82' },
      { key: 'Mercado Libre', amount: '950.00', share: '38.78' },
      { key: '', amount: '300.00', share: '12.24' },
      { key: null, amount: '200.00', share: '8.16' },
    ]);
  });

  it('filtros por tipo y origen; tipo y origen se corrigen también en una venta cobrada (lo demás no)', async () => {
    const items = await jobs.list(userId, 'all', NOW, undefined, { kind: 'item' });
    expect(items.items.map((j) => j.description).sort()).toEqual(['Audífonos', 'Funda', 'Mesa']);
    expect((await jobs.list(userId, 'all', NOW, undefined, { origin: 'MERCADO LIBRE' })).items).toHaveLength(2);
    expect((await jobs.list(userId, 'all', NOW, undefined, { origin: '' })).items.map((j) => j.description).sort()).toEqual(['Reparación', 'Trabajo viejo']);
    const u = await jobs.update(userId, saleId, { origin: 'En persona' }, NOW);
    expect(u).toMatchObject({ status: 'collected', origin: 'En persona', kind: 'item' });
    expect(await rejection(jobs.update(userId, saleId, { origin: 'x', description: 'otra' }, NOW))).toMatchObject({ status: 409, code: 'JOB_NOT_OPEN' });
    await jobs.update(userId, saleId, { origin: 'Mercado Libre' }, NOW);
    const x = await exporter.exportAll(userId, { kind: 'item' }, NOW);
    expect(x.buffer.length).toBeGreaterThan(1000);
  });

  it('cancelar una venta (por cobrar) = mismo flujo que un trabajo: guarda lo no recuperado y no borra nada', async () => {
    const v = await jobs.create(userId, { description: 'Bicicleta', kind: 'item', origin: 'Facebook', agreed_amount: 2500, date: '2026-11-18' }, NOW);
    expect(v).toMatchObject({ kind: 'item', origin: 'Facebook', income_category: 'VENTA', receivable: '2500.00' });
    const movs = await prisma.debitTransaction.count({ where: { userId } });
    const c = await jobs.cancel(userId, v.id, { note: 'no pagó' }, NOW);
    expect(c).toMatchObject({ status: 'cancelled', written_off: '2500.00', receivable: '0.00' });
    expect(await prisma.job.count({ where: { id: v.id } })).toBe(1);
    expect(await prisma.debitTransaction.count({ where: { userId } })).toBe(movs);
    // Una venta YA cobrada no se cancela (sin devoluciones).
    expect(await rejection(jobs.cancel(userId, saleId, {}, NOW))).toMatchObject({ status: 409, code: 'JOB_NOT_OPEN' });
  });

  it('venta de artículo sin conexión repetida (misma Idempotency-Key) = un solo registro', async () => {
    const body = { description: 'Lámpara', kind: 'item', origin: 'Mercado Libre', account_id: cashId, date: '2026-11-19', net_amount: 450 };
    const key = randomUUID();
    const a = await quick(body, key);
    const b = await quick(body, key);
    expect(b.id).toBe(a.id);
    expect(await prisma.job.count({ where: { userId, description: 'Lámpara' } })).toBe(1);
    expect(await prisma.jobPayment.count({ where: { jobId: a.id } })).toBe(1);
  });
});
