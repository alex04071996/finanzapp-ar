import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { LoansGivenService } from './loans-given.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `collect()` y `cancel()` ya bloquean
// el préstamo otorgado (`locked()`: `SELECT id FROM loans_given ... FOR
// UPDATE`, releyendo lo cobrado DENTRO de la tx). Grupo (A): solo se
// confirma el mecanismo ya existente, sin tocar código.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_lgivenrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al cobrar un préstamo otorgado (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const given = new LoansGivenService(prisma, accounts);
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta lgivenrace', type: AccountType.cash, initial_balance: 2000 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos cobros en paralelo por casi todo el pendiente: solo uno se aplica', async () => {
    const loan = await given.create(userId, { borrower: 'Deudor lgivenrace', amount: 1000, date: '2026-11-20', account_id: accId });
    const dto = { amount: 999, date: '2026-11-21' };

    const [s1, s2] = await Promise.all([status(given.collect(userId, loan.id, dto)), status(given.collect(userId, loan.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const after = await given.detail(userId, loan.id);
    expect(after.collected).toBe('999.00'); // nunca 1998.00
    expect(after.collections.length).toBe(1);
  });
});
