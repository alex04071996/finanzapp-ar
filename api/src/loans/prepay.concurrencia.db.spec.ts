import { HttpException } from '@nestjs/common';
import { AccountType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { LoansService } from './loans.service';
import { LoansGivenService } from './loans-given.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, puntos 4 y 5) — dos abonos a capital en paralelo
// por (casi) todo el saldo pendiente ya no pueden aplicarse los dos sobre el
// mismo saldo obsoleto. Antes del fix: `prepay()` leía `pending`/`current`
// ANTES de abrir la `$transaction`; con dos peticiones simultáneas ambas
// veían el mismo saldo pendiente grande y ambas pasaban la validación (doble
// abono, doble retiro de la cuenta). El fix bloquea el préstamo (`FOR
// UPDATE`) dentro de la tx, antes de releer `pending`: la segunda, tras el
// candado, ve el saldo YA reducido por la primera y se rechaza con 400
// (el monto pedido excede lo que en verdad queda pendiente).
// Nota: la prueba de carrera de abajo deja 1 peso de saldo pendiente (no el
// saldo exacto) a propósito, para aislar el escenario de concurrencia del de
// liquidación total (ver la prueba dedicada más abajo, "liquidar por
// completo un préstamo SIN abonos previos").
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_prepayrace_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera en el abono a capital de préstamos (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const creditTx = new CreditTransactionsService(prisma);
  const notifications = new NotificationsService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const loans = new LoansService(prisma, accounts, occ, new LoansGivenService(prisma, accounts));
  let userId = '';
  let cashId = '';

  async function cleanup(id: string) {
    await prisma.loanPayment.deleteMany({ where: { userId: id } });
    await prisma.loanPrepayment.deleteMany({ where: { loan: { userId: id } } });
    await prisma.debitTransaction.deleteMany({ where: { userId: id } });
    await prisma.recurringOccurrence.deleteMany({ where: { template: { userId: id } } });
    await prisma.recurringTemplate.deleteMany({ where: { userId: id } });
    await prisma.loan.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } });
  }

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await cleanup(u.id);
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Nómina prepayrace', type: AccountType.cash, initial_balance: 50000 })).id;
  });

  afterAll(async () => {
    if (userId) await cleanup(userId);
    await prisma.$disconnect();
  });

  it('dos abonos en paralelo por casi todo el saldo pendiente: solo uno se aplica, nunca los dos juntos', async () => {
    const d = await loans.create(
      userId,
      { kind: 'personal', lender: 'Banco Carrera', principal: 10000, annual_rate: 24, term_payments: 6, frequency: 'monthly', first_payment_date: '2026-10-15', disbursement_date: '2026-09-15', account_id: cashId, register_disbursement: true },
      at('2026-09-20'),
    );
    const outstanding = Number(d.outstanding);
    const amount = outstanding - 1; // deja $1 pendiente: evita el bug preexistente de liquidar en 0 pagos.

    const [s1, s2] = await Promise.all([
      status(loans.prepay(userId, d.id, { amount, date: '2026-09-20', mode: 'reduce_term' }, at('2026-09-20'))),
      status(loans.prepay(userId, d.id, { amount, date: '2026-09-20', mode: 'reduce_term' }, at('2026-09-20'))),
    ]);

    // Exactamente una de las dos tuvo éxito (0) y la otra fue rechazada (400):
    // tras el candado, la segunda relee un saldo pendiente de solo ~$1 y el
    // monto pedido (casi todo el saldo ORIGINAL) ya lo excede.
    expect([s1, s2].sort()).toEqual([0, 400]);

    const prepayments = await prisma.loanPrepayment.findMany({ where: { loanId: d.id } });
    expect(prepayments.length).toBe(1); // nunca dos abonos

    const after = await prisma.debitAccount.findUniqueOrThrow({ where: { id: cashId } });
    // 50000 inicial + 10000 desembolso − UN solo abono de `amount`.
    expect(after.currentBalance.toFixed(2)).toBe((60000 - amount).toFixed(2));
  });

  it('liquidar por completo un préstamo SIN abonos previos: 201 (no truena) y queda liquidado', async () => {
    const d = await loans.create(
      userId,
      { kind: 'personal', lender: 'Banco Liquidación Total', principal: 5000, annual_rate: 18, term_payments: 4, frequency: 'monthly', first_payment_date: '2026-10-15', disbursement_date: '2026-09-15', account_id: cashId, register_disbursement: true },
      at('2026-09-20'),
    );
    const outstanding = Number(d.outstanding);

    // No debe lanzar (antes: PrismaClientUnknownRequestError por maxOccurrences=0).
    await loans.prepay(userId, d.id, { amount: outstanding, date: '2026-09-20', mode: 'reduce_term' }, at('2026-09-20'));

    const loan = await prisma.loan.findUniqueOrThrow({ where: { id: d.id } });
    expect(loan.status).toBe('paid_off');
    expect(await prisma.loanScheduleRow.count({ where: { loanId: d.id, paid: false } })).toBe(0);

    const template = await prisma.recurringTemplate.findFirstOrThrow({ where: { loanId: d.id } });
    expect(template.status).toBe('paused');
    expect(template.maxOccurrences).toBeGreaterThanOrEqual(1); // nunca 0: violaría recurring_templates_end_chk
  });
});
