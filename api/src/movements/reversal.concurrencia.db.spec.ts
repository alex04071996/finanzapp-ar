import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { MovementReversalService } from './movement-reversal.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `reverse()` YA bloquea la operación
// (`SELECT ... FOR UPDATE` por operation_id) antes de leer sus filas y antes
// de comprobar que no esté ya anulada: dos anulaciones simultáneas de la
// MISMA operación se serializan, nunca las dos crean su propia anulación.
// Grupo (A) del plan: solo se confirma el mecanismo ya existente, sin tocar
// código.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_revracea_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al anular dos veces la misma operación (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const reversals = new MovementReversalService(prisma, accounts, cycles);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos anulaciones en paralelo del MISMO traspaso: solo una se anula, nunca las dos', async () => {
    const from = (await accounts.create(userId, { name: 'Cuenta origen revrace', type: AccountType.cash, initial_balance: 1000 })).id;
    const to = (await accounts.create(userId, { name: 'Cuenta destino revrace', type: AccountType.cash, initial_balance: 0 })).id;
    await accounts.transfer(userId, { from_account_id: from, to_account_id: to, amount: 300, transaction_date: '2026-11-20' });
    const row = await prisma.debitTransaction.findFirstOrThrow({ where: { userId, type: 'transfer_out' } });

    const [s1, s2] = await Promise.all([status(reversals.reverse(userId, row.id)), status(reversals.reverse(userId, row.id))]);

    expect([s1, s2].sort()).toEqual([0, 409]); // una anula, la otra ve ALREADY_REVERSED

    const reversalRows = await prisma.debitTransaction.count({ where: { userId, reversalOf: { not: null } } });
    expect(reversalRows).toBe(2); // una sola anulación (2 filas: entra y sale), nunca el doble
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: from } })).currentBalance.toFixed(2)).toBe('1000.00');
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: to } })).currentBalance.toFixed(2)).toBe('0.00');
  });
});
