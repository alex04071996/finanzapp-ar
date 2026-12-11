import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { JobsService } from './jobs.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `addPayment()`, `quickSale()`,
// `removePayment()`, `addRefund()` y `removeRefund()` comparten el MISMO
// candado (`locked()`: `SELECT id FROM jobs ... FOR UPDATE`, releyendo el
// pendiente/lo cobrado DENTRO de la tx). Grupo (A): solo se confirma el
// mecanismo ya existente, sin tocar código. Dos cobros (o dos devoluciones)
// en paralelo que juntos rebasarían el pendiente (o lo devuelto) nunca se
// aplican ambos.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_jobrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carreras en cobros y devoluciones de trabajos (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const jobs = new JobsService(prisma, accounts);
  let userId = '';
  let accId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    accId = (await accounts.create(userId, { name: 'Cuenta jobrace', type: AccountType.cash, initial_balance: 0 })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos cobros en paralelo por casi todo el pendiente: solo uno se aplica', async () => {
    const job = await jobs.create(userId, { description: 'Trabajo jobrace', agreed_amount: 1000, date: '2026-11-20' });
    const dto = { account_id: accId, date: '2026-11-20', net_amount: 999 };

    const [s1, s2] = await Promise.all([status(jobs.addPayment(userId, job.id, dto)), status(jobs.addPayment(userId, job.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const detail = await jobs.detail(userId, job.id);
    expect(detail.payments_count).toBe(1);
    expect(detail.covered).toBe('999.00');
  });

  it('dos devoluciones en paralelo por casi todo lo recibido: solo una se aplica', async () => {
    const job = await jobs.create(userId, { description: 'Trabajo refundrace', agreed_amount: 1000, date: '2026-11-20' });
    await jobs.addPayment(userId, job.id, { account_id: accId, date: '2026-11-20', net_amount: 1000 }); // cobrado
    const dto = { account_id: accId, date: '2026-11-21', amount: 999 };

    const [s1, s2] = await Promise.all([status(jobs.addRefund(userId, job.id, dto)), status(jobs.addRefund(userId, job.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const detail = await jobs.detail(userId, job.id);
    expect(detail.refunds?.length).toBe(1);
    expect(detail.refunded).toBe('999.00');
  });
});
