import { HttpException } from '@nestjs/common';
import { AccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PeriodsService } from '../periods/periods.service';
import { AccountsService } from './accounts.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1) — núcleo compartido `routeWithdrawal`/`routeDeposit`.
// 1) Dos gastos en paralelo por el monto EXACTO del saldo disponible: antes
//    del fix, ambos leían el mismo saldo (sin bloqueo) y ambos pasaban la
//    validación de saldo insuficiente, dejando la cuenta en negativo.
// 2) Dos traspasos CRUZADOS (A→B y B→A) en paralelo: deben terminar sin
//    deadlock (el candado se toma siempre en orden de id ascendente) y con
//    los saldos finales correctos.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_retrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera y deadlock en retiros/traspasos de débito (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos gastos en paralelo por el monto exacto del saldo: solo uno se aplica, nunca queda en negativo', async () => {
    const acc = await accounts.create(userId, { name: 'Gasto carrera', type: AccountType.cash, initial_balance: 1000 });
    const today = new Date();

    const [s1, s2] = await Promise.all([
      status(accounts.applyExpense(userId, acc.id, new Prisma.Decimal(1000), 'gasto 1', today)),
      status(accounts.applyExpense(userId, acc.id, new Prisma.Decimal(1000), 'gasto 2', today)),
    ]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const after = await prisma.debitAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(after.currentBalance.toFixed(2)).toBe('0.00'); // nunca negativo
  });

  it('dos traspasos cruzados A→B y B→A en paralelo: sin deadlock, saldos finales correctos', async () => {
    const a = await accounts.create(userId, { name: 'Cuenta A', type: AccountType.cash, initial_balance: 1000 });
    const b = await accounts.create(userId, { name: 'Cuenta B', type: AccountType.cash, initial_balance: 1000 });
    const today = new Date();

    const [s1, s2] = await Promise.all([
      status(accounts.transfer(userId, { from_account_id: a.id, to_account_id: b.id, amount: 300, transaction_date: today.toISOString().slice(0, 10) })),
      status(accounts.transfer(userId, { from_account_id: b.id, to_account_id: a.id, amount: 200, transaction_date: today.toISOString().slice(0, 10) })),
    ]);

    // Ninguna de las dos murió por deadlock (ninguna devuelve -1/código inesperado).
    expect(s1).toBe(0);
    expect(s2).toBe(0);

    const afterA = await prisma.debitAccount.findUniqueOrThrow({ where: { id: a.id } });
    const afterB = await prisma.debitAccount.findUniqueOrThrow({ where: { id: b.id } });
    // A: 1000 − 300 (sale) + 200 (entra) = 900. B: 1000 − 200 + 300 = 1100.
    expect(afterA.currentBalance.toFixed(2)).toBe('900.00');
    expect(afterB.currentBalance.toFixed(2)).toBe('1100.00');
  });
});
