import { HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { BrokersService } from './brokers.service';
import { ExpectedDividendsService } from './expected-dividends.service';
import { PriceProviderRegistry } from './prices/price-provider';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `confirm()`/`skip()` ya bloquean la
// casa de bolsa (`FOR UPDATE`) y además dependen del único (casa, emisora,
// mes) de `expected_dividend_resolutions`: dos confirmaciones en paralelo
// del MISMO dividendo esperado nunca abonan el efectivo dos veces. Grupo
// (A): solo se confirma el mecanismo ya existente, sin tocar código.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_expdivrace_';
const NOW = new Date('2026-12-01T00:00:00.000Z'); // 30/11/2026 18:00 en UTC-6

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al confirmar un dividendo esperado (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  const expected = new ExpectedDividendsService(prisma, brokers);
  let userId = '';
  let brokerId = '';
  let walmex = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    brokerId = (await brokers.create(userId, { name: 'Casa expdivrace', opening_cash: 5000, date: '2026-10-01' }, NOW)).broker.id;
    await brokers.createTrade(userId, brokerId, { instrument: { ticker: 'WALMEXRACE' }, side: 'buy', date: '2026-10-02', titles: 15, price: 60 }, NOW);
    walmex = (await prisma.instrument.findFirstOrThrow({ where: { userId, ticker: 'WALMEXRACE' } })).id;
    await brokers.updateInstrument(userId, walmex, { pays_dividends: true, dividend_months: [11], dividend_per_share: 2.5 }, NOW);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos confirmaciones en paralelo del MISMO dividendo esperado: solo una abona el efectivo', async () => {
    const before = (await prisma.broker.findUniqueOrThrow({ where: { id: brokerId } })).cashBalance;
    const dto = { instrument_id: walmex, month: '2026-11', net: 33.75 };

    const [s1, s2] = await Promise.all([
      status(expected.confirm(userId, brokerId, dto, undefined, NOW)),
      status(expected.confirm(userId, brokerId, dto, undefined, NOW)),
    ]);

    expect([s1, s2].sort()).toEqual([0, 409]);
    const after = await prisma.broker.findUniqueOrThrow({ where: { id: brokerId } });
    expect(after.cashBalance.toFixed(2)).toBe(before.plus(33.75).toFixed(2)); // una sola acreditación
    expect(await prisma.dividend.count({ where: { userId, brokerId } })).toBe(1);
  });
});
