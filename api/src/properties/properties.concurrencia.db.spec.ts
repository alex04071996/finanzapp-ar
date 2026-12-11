import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { PropertiesService } from './properties.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `sell()` y `createContract()` ya
// bloquean el inmueble (`SELECT ... FOR UPDATE`) antes de comprobar su
// estado. Grupo (A): solo se confirma el mecanismo ya existente, sin tocar
// código. Dos ventas (o dos contratos) en paralelo del MISMO inmueble: solo
// una se aplica, nunca las dos.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_proprace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carreras en inmuebles (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const notifications = new NotificationsService(prisma);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const props = new PropertiesService(prisma, accounts, occ);
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta proprace', type: AccountType.cash, initial_balance: 0 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos ventas en paralelo del MISMO inmueble: solo una se aplica', async () => {
    const p = await props.create(userId, {
      name: 'Depa venrace',
      type: 'departamento',
      purchase_date: '2026-01-01',
      purchase_price: 1000000,
      initial_valuation: { value: 1000000 },
    });
    const dto = { date: '2026-11-20', price: 1200000, account_id: accId };

    const [s1, s2] = await Promise.all([status(props.sell(userId, p.property.id, dto)), status(props.sell(userId, p.property.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 409]);
    expect((await prisma.debitAccount.findUniqueOrThrow({ where: { id: accId } })).currentBalance.toFixed(2)).toBe('1200000.00'); // una sola venta aplicada
    const after = await props.detail(userId, p.property.id);
    expect(after.property.status).toBe('sold');
  });

  it('dos contratos de renta en paralelo del MISMO inmueble: solo uno se crea', async () => {
    const p = await props.create(userId, {
      name: 'Depa contractrace',
      type: 'departamento',
      purchase_date: '2026-01-01',
      purchase_price: 1000000,
      initial_valuation: { value: 1000000 },
    });
    const dto = { tenant: 'Inquilino contractrace', amount: 8000, payment_day: 5, account_id: accId, start_date: '2026-11-01' };

    const [s1, s2] = await Promise.all([
      status(props.createContract(userId, p.property.id, dto)),
      status(props.createContract(userId, p.property.id, dto)),
    ]);

    expect([s1, s2].sort()).toEqual([0, 409]);
    const contracts = await prisma.rentalContract.count({ where: { propertyId: p.property.id, status: 'active' } });
    expect(contracts).toBe(1);
  });
});
