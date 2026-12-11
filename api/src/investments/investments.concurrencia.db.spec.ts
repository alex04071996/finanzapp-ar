import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { InvestmentsService } from './investments.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `update()` y `settle()` ya bloquean
// la inversión a plazo (`lockedActive()`: `SELECT ... FOR UPDATE`, exigiendo
// que siga "active" DENTRO de la MISMA tx). Grupo (A): solo se confirma el
// mecanismo ya existente, sin tocar código. Dos cierres en paralelo de la
// MISMA inversión: solo uno se aplica, nunca el capital regresa dos veces.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_investrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al cerrar una inversión a plazo (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const inv = new InvestmentsService(prisma, accounts);
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta investrace', type: AccountType.cash, initial_balance: 20000 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos cierres en paralelo de la MISMA inversión: solo uno regresa el capital', async () => {
    const t = await inv.create(userId, {
      institution: 'Banco investrace',
      type: 'AL_VENCIMIENTO',
      amount: 10000,
      annual_rate: 10,
      day_basis: 360,
      start_date: '2026-10-01',
      maturity_date: '2026-11-20',
      source_account_id: accId,
    });
    const dto = { kind: 'maturity' as const, date: '2026-11-20', received_amount: 10200, payout_account_id: accId };

    const [s1, s2] = await Promise.all([status(inv.settle(userId, t.id, dto)), status(inv.settle(userId, t.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 409]);
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: accId } })).currentBalance.toFixed(2)).toBe('20200.00'); // 20000 − 10000 (apertura) + 10200 (una sola vez, nunca + 10200 de nuevo)
    const after = await inv.detail(userId, t.id);
    expect(after.status).toBe('matured');
  });
});
