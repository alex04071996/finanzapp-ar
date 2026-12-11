import { HttpException } from '@nestjs/common';
import { AccountType, PeriodStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import { PeriodsService } from './periods.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, punto 10) — dos cortes mensuales en paralelo ya
// no pueden cerrar DOS VECES el mismo periodo ni dejar más de un periodo
// abierto a la vez. Antes del fix: `close()` buscaba el periodo abierto con
// `findFirst` simple (sin bloqueo); si las dos peticiones leían ESE MISMO
// periodo al mismo tiempo (antes de que cualquiera comitiera), ambas lo
// cerraban y ambas creaban su propio "siguiente" periodo abierto, rompiendo
// el invariante "un solo periodo abierto por usuario" y duplicando la
// reconciliación de ese periodo. El fix bloquea el periodo (`FOR UPDATE`) y
// relee su estado DESPUÉS del candado: la segunda, si de verdad alcanzó a
// leer el MISMO periodo que la primera, lo ve ya cerrado tras el candado y
// se rechaza con 409.
// Nota: si la segunda petición, por timing, llega a leer el periodo
// "siguiente" YA CREADO por la primera (ejecución efectivamente secuencial,
// no una carrera real), cerrarlo también es correcto — por eso la prueba no
// fija los códigos de estado exactos, sino el invariante real: nunca dos
// periodos abiertos a la vez, y ningún periodo cerrado/reconciliado dos veces.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_closerace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('H-1 — carrera en el corte mensual (BD de dev)', () => {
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
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos cortes en paralelo: ningún periodo se cierra/reconcilia dos veces, nunca queda más de uno abierto', async () => {
    const acc = await accounts.create(userId, { name: 'Cuenta closerace', type: AccountType.cash, initial_balance: 1000 });
    const original = await periods.ensureOpenPeriodExists(userId);
    const dto = { account_balances: [{ account_id: acc.id, reported_balance: 1000 }] };

    const [s1, s2] = await Promise.all([
      status(periods.close(userId, dto)),
      status(periods.close(userId, dto)),
    ]);

    // Al menos una tuvo éxito; ninguna terminó en un error inesperado (-1).
    expect(s1 === 0 || s2 === 0).toBe(true);
    expect([s1, s2]).not.toContain(-1);

    const openPeriods = await prisma.monthlyPeriod.findMany({ where: { userId, status: PeriodStatus.open } });
    expect(openPeriods.length).toBe(1); // nunca dos periodos abiertos a la vez

    // El periodo ORIGINAL (el que ambas peticiones pudieron ver como abierto
    // al mismo tiempo) quedó reconciliado UNA sola vez, nunca dos.
    const recs = await prisma.monthlyReconciliation.findMany({ where: { periodId: original.id, accountId: acc.id } });
    expect(recs.length).toBe(1);
  });

  // ───────────────────────────────────────────────────────────────────────
  // Metodología punto 3 (segunda barrera) — índice único PARCIAL
  // `monthly_periods_one_open_per_user` (WHERE status = 'open'), además del
  // candado de arriba. Protege un hueco que el candado NO cubre: el candado
  // de close() solo serializa contra OTRO close() sobre el MISMO periodo
  // abierto; no contra ensureOpenPeriodExists() (sin candado, usado por
  // accounts.service.ts), que podría insertar un "abierto" nuevo justo en la
  // ventana en la que close() ya cerró el viejo pero no ha creado el
  // siguiente. El índice es la red de seguridad a nivel de BD para ESE caso.
  // ───────────────────────────────────────────────────────────────────────

  it('el índice único parcial rechaza un segundo periodo "open" para el mismo usuario (a nivel de BD)', async () => {
    const u2 = (await prisma.user.create({ data: { username: `${PREFIX}idx_${Date.now()}`, passwordHash: 'x' } })).id;
    try {
      let releaseLock!: () => void;
      const released = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let notifyInserted!: (id: string) => void;
      const inserted = new Promise<string>((resolve) => {
        notifyInserted = resolve;
      });

      // Mantiene abierta (sin comitear) una transacción que inserta el
      // PRIMER periodo "open" de este usuario (el único que existirá al
      // final). Mientras no comitee, un segundo insert "open" para ese
      // mismo usuario debe quedarse esperando: el índice único no puede
      // decidir el conflicto hasta saber si esta primera fila en verdad
      // llega a existir (commit) o no (rollback).
      const holder = prisma.$transaction(async (tx) => {
        const row = await tx.monthlyPeriod.create({
          data: { userId: u2, periodMonth: 12, periodYear: 2099, startDate: new Date('2099-12-01'), status: 'open' },
        });
        notifyInserted(row.id);
        await released;
      });

      const first = { id: await inserted }; // el insert de la transacción está hecho, sin comitear

      // Un segundo insert "open" para el MISMO usuario, en otra transacción:
      // debe esperar (el índice único no decide hasta que la primera
      // comitee o revierta) y, cuando la primera comitea, debe rechazarse.
      const secondInsert = prisma.monthlyPeriod.create({
        data: { userId: u2, periodMonth: 11, periodYear: 2099, startDate: new Date('2099-11-01'), status: 'open' },
      });

      const stillPending = await Promise.race([
        secondInsert.then(
          () => false,
          () => false,
        ),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 400)),
      ]);
      expect(stillPending).toBe(true);

      releaseLock();
      await holder; // comitea el primer insert en conflicto

      await expect(secondInsert).rejects.toMatchObject({ code: 'P2002' });

      // Solo queda abierto el PRIMERO (el que sí comiteó); el segundo intento
      // nunca llegó a existir.
      const stillOpen = await prisma.monthlyPeriod.findMany({ where: { userId: u2, status: PeriodStatus.open } });
      expect(stillOpen.map((p) => p.id)).toEqual([first.id]);
    } finally {
      await prisma.monthlyPeriod.deleteMany({ where: { userId: u2 } });
      await prisma.user.delete({ where: { id: u2 } });
    }
  });

  it('ensureOpenPeriodExists() choca con el índice (otra transacción ya insertó el "open"): se recupera devolviendo ESE, nunca truena', async () => {
    const u3 = (await prisma.user.create({ data: { username: `${PREFIX}ensure_${Date.now()}`, passwordHash: 'x' } })).id;
    try {
      let releaseLock!: () => void;
      const released = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let notifyInserted!: (id: string) => void;
      const inserted = new Promise<string>((resolve) => {
        notifyInserted = resolve;
      });

      // Simula la carrera real con accounts.service.ts: otra transacción
      // (sin candado tampoco, igual que ensureOpenPeriodExists) ya insertó
      // el "open" de este usuario pero no ha comiteado todavía.
      const holder = prisma.$transaction(async (tx) => {
        const row = await tx.monthlyPeriod.create({
          data: { userId: u3, periodMonth: 12, periodYear: 2099, startDate: new Date('2099-12-01'), status: 'open' },
        });
        notifyInserted(row.id);
        await released;
      });

      const otherId = await inserted; // insertado, aún sin comitear (invisible a un findFirst normal)

      // ensureOpenPeriodExists() no ve nada con su findFirst (lectura normal,
      // read committed) y trata de crear el suyo — su create() debe quedarse
      // esperando el índice, igual que el insert directo de la prueba anterior.
      const ensurePromise = periods.ensureOpenPeriodExists(u3);
      const stillPending = await Promise.race([
        ensurePromise.then(
          () => false,
          () => false,
        ),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 400)),
      ]);
      expect(stillPending).toBe(true);

      releaseLock();
      await holder; // comitea: ahora sí existe un "open" para u3

      // No truena (500): el catch P2002 lo recupera devolviendo el que
      // ganó la carrera (el de la otra transacción), nunca el suyo.
      const result = await ensurePromise;
      expect(result.id).toBe(otherId);

      const open = await prisma.monthlyPeriod.findMany({ where: { userId: u3, status: PeriodStatus.open } });
      expect(open.length).toBe(1); // nunca dos
    } finally {
      await prisma.monthlyPeriod.deleteMany({ where: { userId: u3 } });
      await prisma.user.delete({ where: { id: u3 } });
    }
  });
});
