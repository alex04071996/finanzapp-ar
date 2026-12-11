import { PrismaService } from '../../prisma/prisma.service';
import { PeriodsService } from '../../debit/periods/periods.service';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { CyclesService } from '../cycles/cycles.service';
import { CardsService } from '../cards/cards.service';
import { CashbackService } from './cashback.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, punto 7) — dos conciliaciones de cashback en
// paralelo (a metas distintas) ya no corrompen el rastro de auditoría.
//
// Verificación DETERMINISTA del candado (reemplaza el intento anterior con
// `Promise.all`, cuya ventana de carrera era demasiado angosta para
// reproducirse de forma confiable): esta prueba abre su PROPIA transacción,
// toma `SELECT … FOR UPDATE` sobre la tarjeta y la mantiene abierta a
// voluntad (sin comitear) mientras llama a `reconcile()`. Mientras el
// candado esté vivo, `reconcile()` debe seguir pendiente (ninguna de sus dos
// posibles resoluciones — éxito o `BadRequestException` — puede decidirse
// todavía). Al liberar el candado, `reconcile()` debe usar el balance FRESCO
// que la otra transacción dejó (100), no el que existía al momento de
// invocarla (50).
//
// Nota sobre qué falla exactamente SIN el fix (confirmado con `git stash` de
// `cashback.service.ts`, nunca de este archivo): la aserción de "sigue
// pendiente" pasa igual en ambos casos — Postgres bloquea el `UPDATE` final
// contra la fila ya tomada con `FOR UPDATE` sin importar si el código de
// producción también la bloqueó explícitamente al leer. Lo que SÍ falla es
// el valor: sin el fix, `previousBalance` se lee con un `findFirst` suelto
// ANTES de abrir la transacción (antes incluso de que exista el candado),
// así que queda con el valor obsoleto (50) en vez del fresco (100) — el
// `CashbackAdjustment` resultante registra una base de auditoría incorrecta.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_reconcilerace_';

(RUN ? describe : describe.skip)('H-1 — candado determinista en la conciliación de cashback (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const cashback = new CashbackService(prisma, cycles);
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

  it('reconcile() espera el candado de otra transacción y, al liberarse, usa el balance FRESCO (no el obsoleto)', async () => {
    const card = await cards.create(userId, { name: 'Tarjeta reconcilerace', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    await prisma.creditCard.update({ where: { id: card.id }, data: { cashbackBalance: 50 } });

    let releaseLock!: () => void;
    const lockReleased = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let notifyLockAcquired!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      notifyLockAcquired = resolve;
    });

    // Esta transacción, controlada manualmente por la prueba, simula una
    // "primera reconciliación" que ya corrió pero todavía no comitea: toma
    // el candado, deja el balance real en 100 (sin comitear) y se queda
    // abierta hasta que la prueba decida soltarla.
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${card.id} FOR UPDATE`;
      await tx.creditCard.update({ where: { id: card.id }, data: { cashbackBalance: 100 } });
      notifyLockAcquired();
      await lockReleased;
    });

    await lockAcquired; // el candado ya está tomado; 100 aún no está comiteado

    const reconcilePromise = cashback.reconcile(userId, card.id, { real_balance: 300 });

    // Mientras el candado esté vivo, reconcile() no puede haber terminado
    // (ni resuelto ni rechazado): la transacción que lo tiene no comitea
    // hasta que esta prueba llame a releaseLock().
    const stillPending = await Promise.race([
      reconcilePromise.then(
        () => false,
        () => false,
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 400)),
    ]);
    expect(stillPending).toBe(true);

    releaseLock();
    await holder; // comitea: el balance real queda en 100

    await reconcilePromise; // ahora sí puede completar

    const adjustment = await prisma.cashbackAdjustment.findFirstOrThrow({
      where: { cardId: card.id },
      orderBy: { createdAt: 'desc' },
    });
    // La base de la auditoría debe ser el balance FRESCO (100, el que dejó la
    // otra transacción mientras reconcile() esperaba), no el que existía al
    // invocarla (50).
    expect(adjustment.previousBalance.toFixed(2)).toBe('100.00');
    expect(adjustment.newBalance.toFixed(2)).toBe('300.00');
    expect(adjustment.adjustmentAmount.toFixed(2)).toBe('200.00');

    const finalCard = await prisma.creditCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(finalCard.cashbackBalance.toFixed(2)).toBe('300.00');
  });
});
