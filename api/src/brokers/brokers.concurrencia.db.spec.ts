import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { BrokersService } from './brokers.service';
import { PriceProviderRegistry } from './prices/price-provider';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — todo mutador de `BrokersService`
// bloquea la casa de bolsa (`lockActive()`/`lock()`: `SELECT ... FOR UPDATE`)
// antes de leer y actualizar su efectivo. Grupo (A): solo se confirma el
// mecanismo ya existente, sin tocar código. Dos retiros en paralelo por casi
// todo el efectivo: solo uno se aplica, nunca el efectivo en negativo.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_brokerrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al retirar efectivo de una casa de bolsa (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta brokerrace', type: AccountType.cash, initial_balance: 0 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos retiros en paralelo por casi todo el efectivo: solo uno se aplica', async () => {
    const b = await brokers.create(userId, { name: 'Casa brokerrace', opening_cash: 1000, date: '2026-11-01' });
    const dto = { account_id: accId, amount: 999, date: '2026-11-20' };

    const [s1, s2] = await Promise.all([status(brokers.withdraw(userId, b.broker.id, dto)), status(brokers.withdraw(userId, b.broker.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const after = await prisma.broker.findUniqueOrThrow({ where: { id: b.broker.id } });
    expect(after.cashBalance.toFixed(2)).toBe('1.00'); // 1000 − 999, nunca negativo
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: accId } })).currentBalance.toFixed(2)).toBe('999.00');
  });
});
