import { HttpException } from '@nestjs/common';
import { AccountType, CycleStatus, DebitTxType, PaymentFrequency, PeriodStatus } from '@prisma/client';
import type { MovementDto } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { civilToday, dateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { MovementsService } from './movements.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-1 — PRUEBA DE CONSISTENCIA (condición del usuario):
// `editable` / `lock_reason` del feed REPLICAN en SQL reglas que viven en los
// servicios. Sobre movimientos de prueba de cada caso se exige:
//   editable = true  ⇒ PATCH y DELETE reales son ACEPTADOS
//   editable = false ⇒ PATCH y DELETE reales son RECHAZADOS (HttpException)
// Si las reglas divergen (cambia un servicio y no el SQL, o al revés) falla.
//
// Corre contra la BD de DESARROLLO (DATABASE_URL del contenedor dev) con un
// usuario desechable `zz_consist_*` que se borra al final (cascada desde users).
// Nunca en producción.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_consist_';

(RUN ? describe : describe.skip)('feed: editable/lock_reason ≡ reglas de PATCH/DELETE (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const movements = new MovementsService(prisma);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } }); // restos de una corrida fallida
    const user = await prisma.user.create({
      data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' },
    });
    userId = user.id;
    const today = dateStr(civilToday(new Date()));

    // Débito: cuenta de efectivo con saldo holgado.
    const cash = await accounts.create(userId, { name: 'Efectivo prueba', type: AccountType.cash, initial_balance: 5000 });
    const other = await accounts.create(userId, { name: 'Destino prueba', type: AccountType.cash, initial_balance: 0 });
    // (1) gasto y depósito en periodo ABIERTO → editables
    await debitTx.create(userId, { account_id: cash.id, type: 'expense', amount: 10, description: 'gasto abierto', transaction_date: today });
    await debitTx.create(userId, { account_id: cash.id, type: 'deposit', amount: 20, description: 'deposito abierto', transaction_date: today });
    // (2) gasto en periodo CERRADO → bloqueado
    await debitTx.create(userId, { account_id: cash.id, type: 'expense', amount: 5, description: 'gasto cerrado', transaction_date: '2025-01-15' });
    await prisma.monthlyPeriod.create({
      data: {
        userId, periodMonth: 1, periodYear: 2025, status: PeriodStatus.closed, closedAt: new Date(),
        startDate: dateOnly(2025, 0, 1), endDate: dateOnly(2025, 0, 31),
      },
    });
    // (3) movimientos del sistema → bloqueados: traspaso (operación), interés, pago de tarjeta
    await accounts.transfer(userId, { from_account_id: cash.id, to_account_id: other.id, amount: 15, transaction_date: today });
    for (const type of [DebitTxType.interest, DebitTxType.credit_payment]) {
      await prisma.debitTransaction.create({
        data: { userId, accountId: cash.id, type, amount: 1, description: `sistema ${type}`, transactionDate: dateOnly(2026, 10, 1) },
      });
    }
    // (4) operación con partes (Fix H1): depósito dividido por el tope y gasto que drena sub + principal → editables
    const inv = await accounts.create(userId, {
      name: 'Inversión prueba', type: AccountType.investment, initial_balance: 900,
      investment_config: { annual_rate: 10, payment_frequency: PaymentFrequency.daily, weekdays_only: false, cap_amount: 1000 },
    });
    await debitTx.create(userId, { account_id: inv.id, type: 'deposit', amount: 300, description: 'deposito con tope', transaction_date: today });
    await debitTx.create(userId, { account_id: inv.id, type: 'expense', amount: 250, description: 'gasto sub+principal', transaction_date: today });
    // (5) cuenta ARCHIVADA → bloqueada
    const arch = await accounts.create(userId, { name: 'Archivada prueba', type: AccountType.cash, initial_balance: 100 });
    await debitTx.create(userId, { account_id: arch.id, type: 'expense', amount: 7, description: 'gasto archivada', transaction_date: today });
    await prisma.debitAccount.update({ where: { id: arch.id }, data: { archivedAt: new Date() } });

    // Crédito: (6) ciclo abierto → editable; (7) ciclo cerrado → bloqueado; (8) tarjeta archivada → bloqueada
    const card = { cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 };
    const open = await cards.create(userId, { name: 'Tarjeta abierta', ...card });
    const closed = await cards.create(userId, { name: 'Tarjeta ciclo cerrado', ...card });
    const archived = await cards.create(userId, { name: 'Tarjeta archivada', ...card });
    const buy = (card_id: string, description: string) =>
      creditTx.create(userId, { card_id, transaction_date: today, amount: 50, description, is_installment: false, has_cashback: false });
    await buy(open.id, 'compra abierta');
    await buy(closed.id, 'compra ciclo cerrado');
    await buy(archived.id, 'compra archivada');
    await prisma.creditCycle.updateMany({ where: { cardId: closed.id }, data: { status: CycleStatus.closed, closedAt: new Date() } });
    await prisma.creditCard.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } }); // cascada: borra todo lo del usuario
    await prisma.$disconnect();
  });

  async function accepted(fn: () => Promise<unknown>): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch (e) {
      if (e instanceof HttpException) return false;
      throw e;
    }
  }

  it('cada caso: editable=true ⇒ PATCH/DELETE aceptados; editable=false ⇒ rechazados', async () => {
    const { items } = await movements.list(userId, { limit: 100 });
    // Gastos antes que depósitos: borrar un depósito primero podría dejar saldo negativo (409
    // legítimo por saldo, no por reglas) y confundiría la comparación.
    const order = (m: MovementDto) => (m.kind === 'expense' ? 0 : 1);
    const feed = [...items].sort((a, b) => order(a) - order(b));

    const results = [];
    for (const m of feed) {
      const svc = m.source === 'credit' ? creditTx : debitTx;
      const patched = await accepted(() => svc.update(userId, m.id, { description: `${m.description} ✓` }));
      const deleted = await accepted(() => svc.remove(userId, m.id));
      results.push({ desc: m.description, editable: m.editable, lock: m.lock_reason, patched, deleted });
    }

    // Cobertura: todos los casos pedidos están presentes.
    const byDesc = Object.fromEntries(results.map((r) => [r.desc, r]));
    for (const d of [
      'gasto abierto', 'deposito abierto', 'gasto cerrado', 'sistema interest', 'sistema credit_payment',
      'deposito con tope', 'gasto sub+principal', 'gasto archivada',
      'compra abierta', 'compra ciclo cerrado', 'compra archivada',
    ]) {
      expect(byDesc[d]).toBeDefined();
    }
    expect(results.some((r) => r.desc.startsWith('Transferencia'))).toBe(true);
    // Las operaciones con partes sí son operaciones (Fix H1).
    expect(items.find((m) => m.description === 'deposito con tope')?.legs.length).toBe(2);
    expect(items.find((m) => m.description === 'gasto sub+principal')?.legs.length).toBe(2);

    // Consistencia: lo que dice el feed ≡ lo que hacen los servicios.
    const divergent = results.filter((r) => r.patched !== r.editable || r.deleted !== r.editable);
    expect(divergent).toEqual([]);
    // Bloqueados siempre con motivo; editables sin motivo.
    for (const r of results) expect(r.lock === null).toBe(r.editable);
    // Ambos lados presentes (la prueba no es trivial).
    expect(results.filter((r) => r.editable).length).toBeGreaterThanOrEqual(5);
    expect(results.filter((r) => !r.editable).length).toBeGreaterThanOrEqual(6);
  });
});
