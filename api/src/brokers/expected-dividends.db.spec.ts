import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { StatsService } from '../stats/stats.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { BrokersService } from './brokers.service';
import { ExpectedDividendsService } from './expected-dividends.service';
import { PriceProviderRegistry } from './prices/price-provider';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — dividendos esperados contra la BD de DESARROLLO con un usuario
// desechable `zz_div_*` y "hoy" fijo = 30/11/2026. Casos de la fase: 15 títulos en A
// y 10 en B a 2.50 → 37.50 y 25.00; vender todo en B → solo A; confirmar A con neto
// 33.75 → efectivo +33.75 y nada en Estadísticas; omitir no crea movimiento; la
// confirmación sin conexión repetida (misma Idempotency-Key) = un solo abono.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_div_';
const NOW = new Date('2026-12-01T00:00:00.000Z'); // 30/11/2026 18:00 en UTC-6

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
    return { status: 0 };
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const body = e.getResponse() as { code?: string };
    return { status: e.getStatus(), ...(body.code ? { code: body.code } : {}) };
  }
}

(RUN ? describe : describe.skip)('Fase 10b-1 — dividendos esperados (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const accounts = new AccountsService(prisma, new PeriodsService(prisma), events);
  const stats = new StatsService(prisma);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  const expected = new ExpectedDividendsService(prisma, brokers);
  const idem = new IdempotencyService(prisma);
  let userId = '';
  let A = '';
  let B = '';
  let walmex = '';
  let fibra = '';

  const cash = async (id: string) => (await prisma.broker.findUniqueOrThrow({ where: { id } })).cashBalance.toFixed(2);
  const list = () => expected.list(userId, NOW);

  async function cleanup(id: string) {
    await prisma.scheduledNotification.deleteMany({ where: { userId: id } });
    await prisma.idempotencyKey.deleteMany({ where: { userId: id } });
    await prisma.expectedDividendResolution.deleteMany({ where: { userId: id } });
    await prisma.dividend.deleteMany({ where: { userId: id } });
    await prisma.brokerCashMovement.deleteMany({ where: { userId: id } });
    await prisma.trade.deleteMany({ where: { userId: id } });
    await prisma.instrument.deleteMany({ where: { userId: id } });
    await prisma.broker.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    A = (await brokers.create(userId, { name: 'Casa A', opening_cash: 5000, date: '2026-10-01' }, NOW)).broker.id;
    B = (await brokers.create(userId, { name: 'Casa B', opening_cash: 5000, date: '2026-10-01' }, NOW)).broker.id;
    await brokers.createTrade(userId, A, { instrument: { ticker: 'walmex *' }, side: 'buy', date: '2026-10-02', titles: 15, price: 60 }, NOW);
    walmex = (await prisma.instrument.findFirstOrThrow({ where: { userId, ticker: 'WALMEX*' } })).id;
    await brokers.createTrade(userId, B, { instrument_id: walmex, side: 'buy', date: '2026-10-02', titles: 10, price: 60 }, NOW);
  });
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('activar "Paga dividendos": meses y monto obligatorios; cuenta desde el mes en curso', async () => {
    expect(await rejection(brokers.updateInstrument(userId, walmex, { pays_dividends: true, dividend_per_share: 2.5 }, NOW))).toMatchObject({ status: 400 });
    expect(await rejection(brokers.updateInstrument(userId, walmex, { pays_dividends: true, dividend_months: [11] }, NOW))).toMatchObject({ status: 400 });
    const i = await brokers.updateInstrument(userId, walmex, { pays_dividends: true, dividend_months: [11, 5, 11], dividend_per_share: 2.5 }, NOW);
    expect([i.pays_dividends, i.dividend_months, i.dividend_day, i.dividend_per_share]).toEqual([true, [5, 11], 15, '2.5']);
    expect((await prisma.instrument.findUniqueOrThrow({ where: { id: walmex } })).dividendsFrom?.toISOString().slice(0, 10)).toBe('2026-11-01');
  });

  it('15 títulos en A y 10 en B a 2.50 → pendientes de 37.50 y 25.00 (y en GET /brokers y el paquete)', async () => {
    const r = await list();
    expect(r.pending.map((o) => [o.broker.name, o.instrument.ticker, o.due_date, o.titles, o.estimated])).toEqual([
      ['Casa A', 'WALMEX*', '2026-11-15', '15', '37.50'],
      ['Casa B', 'WALMEX*', '2026-11-15', '10', '25.00'],
    ]);
    expect(r.upcoming).toEqual([]); // mayo queda fuera de los 60 días
    expect((await brokers.list(userId, NOW)).expected_dividends).toEqual(r);
  });

  it('tras vender todo en B (antes de la fecha estimada) solo queda el de A', async () => {
    await brokers.createTrade(userId, B, { instrument_id: walmex, side: 'sell', date: '2026-11-10', titles: 10, price: 61 }, NOW);
    expect((await list()).pending.map((o) => o.broker.name)).toEqual(['Casa A']);
  });

  it('confirmar A con neto 33.75 (sin conexión, repetido) → un solo abono de 33.75 y nada en Estadísticas', async () => {
    const before = await cash(A);
    const incomeBefore = (await stats.month(userId, '2026-11')).totals.income;
    const body = { instrument_id: walmex, month: '2026-11', net: 33.75, withheld: 3.75 };
    const req = { method: 'POST', originalUrl: `/api/brokers/${A}/expected-dividends/confirm`, body, headers: { 'idempotency-key': randomUUID() } };
    const res = { status: () => res, setHeader: () => res } as never;
    const a = await idem.execute(userId, req, res, (s) => expected.confirm(userId, A, body, s, NOW));
    const b = await idem.execute(userId, req, res, (s) => expected.confirm(userId, A, body, s, NOW));
    expect(b).toEqual(JSON.parse(JSON.stringify(a)));
    expect(a.status).toBe('confirmed');
    expect(await cash(A)).toBe((Number(before) + 33.75).toFixed(2));
    const divs = await prisma.dividend.findMany({ where: { userId, brokerId: A } });
    expect(divs.map((d) => [d.net.toFixed(2), d.withheld.toFixed(2), d.date.toISOString().slice(0, 10)])).toEqual([['33.75', '3.75', '2026-11-15']]);
    expect((await stats.month(userId, '2026-11')).totals.income).toBe(incomeBefore);
    expect((await list()).pending).toEqual([]);
    // Otra clave (o en línea) → 409 ALREADY_CONFIRMED, sin duplicar.
    expect(await rejection(expected.confirm(userId, A, body, undefined, NOW))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });
    expect(await prisma.dividend.count({ where: { userId } })).toBe(1);
  });

  it('borrar el dividendo confirmado lo regresa a por confirmar', async () => {
    const d = await prisma.dividend.findFirstOrThrow({ where: { userId, brokerId: A } });
    await brokers.removeDividend(userId, d.id);
    expect((await list()).pending.map((o) => o.estimated)).toEqual(['37.50']);
    await expected.confirm(userId, A, { instrument_id: walmex, month: '2026-11', net: 33.75 }, undefined, NOW);
  });

  it('omitir no crea movimiento; futuro o sin títulos → 400; alertas y calendario de avisos', async () => {
    await brokers.createTrade(userId, A, { instrument: { ticker: 'FIBRAX', type: 'fibra', pays_dividends: true, dividend_months: [11, 12], dividend_day: 31, dividend_per_share: 0.333333 }, side: 'buy', date: '2026-10-05', titles: 3, price: 20 }, NOW);
    fibra = (await prisma.instrument.findFirstOrThrow({ where: { userId, ticker: 'FIBRAX' } })).id;
    const r = await list();
    expect(r.pending.map((o) => [o.instrument.ticker, o.due_date, o.estimated])).toEqual([['FIBRAX', '2026-11-30', '1.00']]);
    expect(r.upcoming.map((o) => [o.instrument.ticker, o.due_date])).toEqual([['FIBRAX', '2026-12-31']]);

    // Alerta del panel (una vez) y evento del calendario.
    const alerts = (await expected.dueAlerts(NOW)).filter((x) => x.userId === userId);
    expect(alerts.map((x) => x.key)).toEqual([r.pending[0].key]);
    const ev = await expected.scheduleEvents(userId, new Date('2026-11-30T00:00:00.000Z'), 60);
    expect(ev.map((e) => [e.type, e.date, e.target])).toEqual([
      ['dividend_due', '2026-11-30', { screen: 'dividend', id: r.pending[0].key, date: '2026-11-30' }],
      ['dividend_due', '2026-12-31', { screen: 'dividend', id: r.upcoming[0].key, date: '2026-12-31' }],
    ]);

    expect(await rejection(expected.confirm(userId, A, { instrument_id: fibra, month: '2026-12', net: 1 }, undefined, NOW))).toMatchObject({ status: 400 });
    expect(await rejection(expected.skip(userId, B, { instrument_id: walmex, month: '2026-11' }, undefined, NOW))).toMatchObject({ status: 400 });

    const before = await cash(A);
    const count = await prisma.dividend.count({ where: { userId } });
    const s = await expected.skip(userId, A, { instrument_id: fibra, month: '2026-11' }, undefined, NOW);
    expect([s.status, s.dividend_id]).toEqual(['skipped', null]);
    expect(await cash(A)).toBe(before);
    expect(await prisma.dividend.count({ where: { userId } })).toBe(count);
    expect((await list()).pending).toEqual([]);
    expect(await rejection(expected.skip(userId, A, { instrument_id: fibra, month: '2026-11' }, undefined, NOW))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });
    expect((await expected.dueAlerts(NOW)).filter((x) => x.userId === userId)).toEqual([]);
  });

  it('apagar "Paga dividendos" limpia meses y monto y quita sus próximos', async () => {
    const i = await brokers.updateInstrument(userId, fibra, { pays_dividends: false }, NOW);
    expect([i.pays_dividends, i.dividend_months, i.dividend_per_share]).toEqual([false, [], null]);
    expect((await list()).upcoming).toEqual([]);
  });
});
