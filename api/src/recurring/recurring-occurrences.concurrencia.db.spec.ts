import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { RecurringOccurrencesService } from './recurring-occurrences.service';
import { RecurringTemplatesService } from './recurring-templates.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `confirm()`/`skip()` ya bloquean la
// ocurrencia (`lockPending()`: `SELECT ... FOR UPDATE`, exigiendo que siga
// "por_confirmar" DENTRO de la MISMA tx que el movimiento). Grupo (A): solo
// se confirma el mecanismo ya existente, sin tocar código. Dos confirmaciones
// en paralelo de la MISMA ocurrencia: solo una registra el movimiento.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_occrace_';
const NOW = new Date('2026-11-20T18:00:00.000Z');

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al confirmar una ocurrencia recurrente (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const notifications = new NotificationsService(prisma);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const templates = new RecurringTemplatesService(prisma, notifications, occ);
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta occrace', type: AccountType.cash, initial_balance: 1000 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos confirmaciones en paralelo de la MISMA ocurrencia: solo una registra el gasto', async () => {
    const t = await templates.create(
      userId,
      {
        kind: 'debit_expense',
        account_id: accId,
        description: 'Gasto occrace',
        amount: 100,
        frequency: 'monthly',
        start_date: '2026-11-15',
        end_type: 'none',
        mode: 'confirm',
      } as never,
      NOW,
    );

    const [s1, s2] = await Promise.all([
      status(occ.confirm(userId, t.id, '2026-11-15', {}, undefined, NOW)),
      status(occ.confirm(userId, t.id, '2026-11-15', {}, undefined, NOW)),
    ]);

    expect([s1, s2].sort()).toEqual([0, 409]);
    const confirmed = await prisma.recurringOccurrence.count({ where: { templateId: t.id, status: 'confirmada' } });
    expect(confirmed).toBe(1);
    const expenses = await prisma.debitTransaction.count({ where: { userId, type: 'expense', recurringOccurrenceId: { not: null } } });
    expect(expenses).toBe(1); // nunca el gasto duplicado
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: accId } })).currentBalance.toFixed(2)).toBe('900.00');
  });
});
