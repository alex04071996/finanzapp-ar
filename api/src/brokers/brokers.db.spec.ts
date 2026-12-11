import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { StatsService } from '../stats/stats.service';
import { SummaryService } from '../summary/summary.service';
import { MovementsService } from '../movements/movements.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { civilToday, dateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { BrokersService } from './brokers.service';
import { BrokersExportService } from './brokers-export.service';
import { PriceProviderRegistry } from './prices/price-provider';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — bolsa contra la BD de DESARROLLO con un usuario desechable `zz_brk_*`.
// Casos de la fase calculados a mano: compras 1 002.90 y 1 203.48, promedio
// 110.319, venta con ganancia 96.14; dividendos 300 → retiro 200 (quedan 100) y
// retiro 1 000 = 300 rendimiento + 700 capital. Comprar o vender no mueve la
// liquidez neta; depositar la baja y sale en "movido a inversiones"; el dividendo
// sin retirar no es ingreso en Estadísticas.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_brk_';
const D = (v: string | number) => new Prisma.Decimal(v);

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Fase 10b — bolsa, liquidez neta y patrimonio total (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const accounts = new AccountsService(prisma, new PeriodsService(prisma), events);
  const cycles = new CyclesService(prisma, accounts);
  const stats = new StatsService(prisma);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  const exporter = new BrokersExportService(brokers, config);
  const now = new Date();
  const today = civilToday(now);
  const todayStr = dateStr(today);
  const month = todayStr.slice(0, 7);
  // Fechas de las operaciones: días 1–4 del mes en curso (nunca futuras). Los primeros días del mes
  // varias caen en la MISMA fecha: el orden lo da la captura (`createdAt` = el `now` que recibe el
  // servicio), así que cada operación usa un reloj que avanza (`tick`), como en producción.
  const day = (n: number) => dateStr(dateOnly(today.getUTCFullYear(), today.getUTCMonth(), Math.min(n, today.getUTCDate())));
  let lastTick = now.getTime();
  const tick = () => new Date((lastTick = Math.max(Date.now(), lastTick + 1)));
  let userId = '';
  let cashId = '';
  let brokerId = '';
  let walmexId = '';

  const balance = async () => (await prisma.debitAccount.findUniqueOrThrow({ where: { id: cashId } })).currentBalance.toFixed(2);
  const netPos = async () => (await summary.getSnapshot(userId)).net_position;
  const income = async () => (await stats.month(userId, month)).totals.income;

  async function cleanup(id: string) {
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.brokerCashMovement.deleteMany({ where: { userId: id } });
    await prisma.dividend.deleteMany({ where: { userId: id } });
    await prisma.trade.deleteMany({ where: { userId: id } });
    await prisma.instrumentPrice.deleteMany({ where: { userId: id } });
    await prisma.instrument.deleteMany({ where: { userId: id } });
    await prisma.broker.deleteMany({ where: { userId: id } });
    await prisma.monthlySnapshot.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina brk', type: AccountType.cash, initial_balance: 0 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId } });
    await prisma.debitAccount.update({ where: { id: cashId }, data: { currentBalance: 20000 } });
    // Foto del día 1 con tarjetas (como la de v1.20.0+): base del Seguimiento mensual.
    await prisma.monthlySnapshot.create({
      data: { userId, month: dateOnly(today.getUTCFullYear(), today.getUTCMonth(), 1), debitTotal: 20000, creditDebtTotal: 0, netPosition: 20000, source: 'auto' },
    });
  });
  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('depositar a bolsa: es traspaso (no gasto), baja la liquidez neta y sale en "movido a inversiones"', async () => {
    const b = await brokers.create(userId, { name: 'Casa A' }, now);
    brokerId = b.broker.id;
    const before = await netPos();
    const incomeBefore = await income();
    const r = await brokers.deposit(userId, brokerId, { account_id: cashId, amount: 5000, date: day(1) }, tick());
    expect(r.broker.cash).toBe('5000.00');
    expect(await balance()).toBe('15000.00');
    const s = await summary.getSnapshot(userId);
    expect(D(s.net_position).minus(before).toFixed(2)).toBe('-5000.00');
    expect(s.liquidity!.net).toBe(s.net_position);
    expect(s.net_worth).toMatchObject({ broker_cash: '5000.00', stocks: '0.00', liquidity_net: s.net_position });
    expect(D(s.net_worth!.total).toFixed(2)).toBe('20000.00'); // patrimonio total sin cambio
    expect(s.monthly_growth.current_month).toMatchObject({ variation: '-5000.00', moved_to_investments: '5000.00', savings_ex_interest: '0.00', cards_included: true, status: 'real_growth' });
    expect((await stats.month(userId, month)).totals.expense).toBe('0.00');
    expect(await income()).toBe(incomeBefore);
    const feed = await movements.list(userId, { kind: ['broker'] } as never);
    expect(feed.items[0]).toMatchObject({ kind: 'broker', flow: 'out', amount: '5000.00', broker: { id: brokerId, name: 'Casa A' } });
  });

  it('compras: 1 002.90 y 1 203.48 → promedio 110.319 SIN redondear; no mueven la liquidez neta', async () => {
    const before = await netPos();
    const r1 = await brokers.createTrade(userId, brokerId, { instrument: { ticker: 'walmex *', name: 'Hiper Norte de México' }, side: 'buy', date: day(2), titles: 10, price: 100, commission: 2.5, vat: 0.4 }, tick());
    expect(r1.message).toContain('1002.90');
    const d1 = await brokers.detail(userId, brokerId);
    walmexId = d1.positions[0]!.instrument.id;
    expect(d1.positions[0]!.instrument).toMatchObject({ ticker: 'WALMEX*', type: 'stock', market: 'BMV' });
    await brokers.createTrade(userId, brokerId, { instrument_id: walmexId, side: 'buy', date: day(3), titles: 10, price: 120, commission: 3, vat: 0.48 }, tick());
    const d = await brokers.detail(userId, brokerId);
    expect(d.positions[0]).toMatchObject({ titles: '20', avg_cost: '110.319', cost_basis: '2206.38', priced: false, market_value: '2206.38', unrealized_gain: null });
    expect(d.broker.cash).toBe('2793.62');
    expect(d.broker.last_trade).toMatchObject({ commission: '3', vat: '0.48' }); // valores por omisión del siguiente
    expect(await netPos()).toBe(before);
  });

  it('venta 5 @ 130 con comisión 1.95 + IVA 0.312 → neto 647.738 − costo 551.595 = 96.14; no se vende de más', async () => {
    const before = await netPos();
    await brokers.createTrade(userId, brokerId, { instrument_id: walmexId, side: 'sell', date: day(4), titles: 5, price: 130, commission: 1.95, vat: 0.312 }, tick());
    const d = await brokers.detail(userId, brokerId);
    expect(d.positions[0]).toMatchObject({ titles: '15', avg_cost: '110.319', realized_gain: '96.14' });
    expect(d.trades[0]).toMatchObject({ side: 'sell', total: '647.74', realized_gain: '96.14', vat: '0.312' });
    expect(d.broker.cash).toBe('3441.36'); // 2793.62 + 647.738
    expect(await netPos()).toBe(before);
    expect(await status(brokers.createTrade(userId, brokerId, { instrument_id: walmexId, side: 'sell', date: day(4), titles: 15.5, price: 1 }, tick()))).toBe(400);
    expect(await status(brokers.createTrade(userId, brokerId, { instrument_id: walmexId, side: 'sell', date: '2020-01-01', titles: 1, price: 1 }, tick()))).toBe(400); // antes de comprar
    expect(await status(brokers.createTrade(userId, brokerId, { instrument_id: walmexId, side: 'buy', titles: 100, price: 100 }, tick()))).toBe(400); // sin efectivo
  });

  it('dividendo: entra al efectivo de la casa de bolsa y NO es ingreso en Estadísticas mientras no se retire', async () => {
    const before = await income();
    const r = await brokers.createDividend(userId, brokerId, { instrument_id: walmexId, date: day(4), gross: 333.33, withheld: 33.33, net: 300 }, tick());
    expect(r.broker).toMatchObject({ cash: '3741.36', dividends_pending: '300.00' });
    expect(await income()).toBe(before);
  });

  it('retiro: pendientes 300 → 200 = 200 rendimiento (quedan 100); deshacer; 1 000 = 300 rendimiento + 700 capital', async () => {
    const incomeBefore = await income();
    const bank0 = await balance();
    const r1 = await brokers.withdraw(userId, brokerId, { account_id: cashId, amount: 200, date: day(4) }, tick());
    expect(r1.broker.dividends_pending).toBe('100.00');
    expect(D(await income()).minus(incomeBefore).toFixed(2)).toBe('200.00');
    expect(await status(brokers.withdraw(userId, brokerId, { account_id: cashId, amount: 50, yield_part: 51, date: day(4) }, tick()))).toBe(400); // solo se baja
    const mv = (await brokers.detail(userId, brokerId)).cash_movements.find((m) => m.kind === 'withdrawal')!;
    expect(mv).toMatchObject({ amount: '200.00', yield_part: '200.00', capital_part: '0.00' });
    await brokers.removeCashMovement(userId, mv.id);
    expect(await balance()).toBe(bank0);
    expect(await income()).toBe(incomeBefore);

    const r2 = await brokers.withdraw(userId, brokerId, { account_id: cashId, amount: 1000, date: day(4) }, tick());
    expect(r2.message).toContain('300.00 de rendimientos y 700.00 de capital');
    expect(r2.broker).toMatchObject({ dividends_pending: '0.00', cash: '2741.36' });
    expect(D(await balance()).minus(bank0).toFixed(2)).toBe('1000.00');
    const st = await stats.month(userId, month);
    expect(D(st.totals.income).minus(incomeBefore).toFixed(2)).toBe('300.00'); // solo la parte "rendimiento"
    const rows = await prisma.debitTransaction.findMany({ where: { userId, brokerId, type: { in: ['interest', 'broker_withdrawal'] } } });
    expect(rows.map((r) => `${r.type}:${r.amount.toFixed(2)}`).sort()).toEqual(['broker_withdrawal:700.00', 'interest:300.00']);
    expect(new Set(rows.map((r) => r.operationId)).size).toBe(1);
    const s = await summary.getSnapshot(userId);
    expect(s.monthly_growth.current_month!.moved_to_investments).toBe('4300.00'); // 5 000 − 700 de capital
    expect(await status(brokers.withdraw(userId, brokerId, { account_id: cashId, amount: 999_999, date: day(4) }, tick()))).toBe(400);
  });

  it('precio manual → valor de mercado y fecha; "ya la tenía" sin precio = costo (marcado); patrimonio total', async () => {
    await brokers.setPrice(userId, walmexId, { price: 125, date: todayStr }, now);
    const r = await brokers.createTrade(userId, brokerId, { instrument: { ticker: 'FUNO11', type: 'fibra' }, side: 'buy', date: day(1), titles: 2, price: 50, opening: true }, tick());
    expect(r.broker.cash).toBe('2741.36'); // no movió el efectivo
    const list = await brokers.list(userId);
    const walmex = list.positions.find((p) => p.instrument.ticker === 'WALMEX*')!;
    expect(walmex).toMatchObject({ priced: true, market_value: '1875.00', unrealized_gain: '220.21' }); // 1875 − 1654.785
    expect(walmex.last_price).toMatchObject({ price: '125', source: 'manual', date: todayStr });
    expect(list.positions.find((p) => p.instrument.ticker === 'FUNO11')).toMatchObject({ priced: false, market_value: '100.00' });
    expect(list.totals).toMatchObject({ cash: '2741.36', positions_value: '1975.00', total: '4716.36', unpriced_count: 1, oldest_price_date: todayStr });
    const s = await summary.getSnapshot(userId);
    expect(s.net_worth).toMatchObject({ broker_cash: '2741.36', stocks: '1975.00', stocks_unpriced: 1, stocks_price_date: todayStr });
    expect(D(s.net_worth!.total).toFixed(2)).toBe(D(s.net_position).plus('2741.36').plus(1975).toFixed(2));
    expect(s.liquidity!.brokers).toBe('4716.36');
  });

  it('archivar con efectivo o posiciones → 409; Excel con posiciones, operaciones y dividendos', async () => {
    expect(await status(brokers.remove(userId, brokerId))).toBe(409);
    const x = await exporter.exportAll(userId);
    expect(x.filename).toBe('bolsa.xlsx');
    expect(x.buffer.length).toBeGreaterThan(1000);
    expect(await status(brokers.removeInstrument(userId, walmexId))).toBe(409);
  });
});
