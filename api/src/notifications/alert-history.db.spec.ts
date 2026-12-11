import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { BrokersService } from '../brokers/brokers.service';
import { ExpectedDividendsService } from '../brokers/expected-dividends.service';
import { PriceProviderRegistry } from '../brokers/prices/price-provider';
import { NotificationsController } from './notifications.controller';
import { NotificationsService, READ_HISTORY_KEEP } from './notifications.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — historial de alertas contra la BD de DESARROLLO (usuario `zz_alerthist_*`):
// leer una alerta de dividendo NO confirma el dividendo; la alerta 31 leída borra la más antigua
// (se conservan 30 leídas); las no leídas nunca se borran; y una alerta borrada no se vuelve a
// mandar (el job consulta el registro de enviadas, no la alerta).
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_alerthist_';
const NOW = new Date('2026-12-01T00:00:00.000Z'); // 30/11/2026 18:00 en UTC-6
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(RUN ? describe : describe.skip)('Fase 12-1 — historial de alertas (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const accounts = new AccountsService(prisma, new PeriodsService(prisma), events);
  const brokers = new BrokersService(prisma, accounts, new PriceProviderRegistry(prisma));
  const expected = new ExpectedDividendsService(prisma, brokers);
  const notifications = new NotificationsService(prisma);
  const ctrl = new NotificationsController(notifications);
  const user = () => ({ id: userId }) as never;
  let userId = '';
  let key = '';

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    const A = (await brokers.create(userId, { name: 'Casa A', opening_cash: 5000, date: '2026-10-01' }, NOW)).broker.id;
    await brokers.createTrade(userId, A, { instrument: { ticker: 'walmex *' }, side: 'buy', date: '2026-10-02', titles: 15, price: 60 }, NOW);
    const walmex = (await prisma.instrument.findFirstOrThrow({ where: { userId, ticker: 'WALMEX*' } })).id;
    await brokers.updateInstrument(userId, walmex, { pays_dividends: true, dividend_months: [11], dividend_per_share: 2.5 }, NOW);
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('leer la alerta de un dividendo (al tocar el aviso local) NO lo confirma; el job no la vuelve a mandar', async () => {
    const due = (await expected.dueAlerts(NOW)).filter((a) => a.userId === userId);
    expect(due).toHaveLength(1);
    key = due[0]!.key;
    // El evento del calendario local trae la alerta que le corresponde.
    const ev = await expected.scheduleEvents(userId, new Date('2026-11-01T06:00:00Z'), 60);
    expect(ev.find((e) => e.target.id === key)?.alert).toEqual({ type: 'dividend_due', reference_id: key });
    await notifications.send({ userId, type: 'dividend_due', title: due[0]!.title, message: due[0]!.message, referenceId: key, referenceType: 'broker_dividend' });
    expect((await ctrl.list(user())).count).toBe(1);

    expect(await ctrl.markReadByReference(user(), { type: 'dividend_due', reference_id: key })).toEqual({ marked: 1 });
    const r = await ctrl.list(user());
    expect([r.count, r.history!.map((n) => n.reference_id)]).toEqual([0, [key]]);
    expect((await expected.list(userId, NOW)).pending.map((o) => o.key)).toEqual([key]); // sigue por confirmar
    expect((await expected.dueAlerts(NOW)).filter((a) => a.userId === userId)).toEqual([]);
  });

  it('la alerta 31 leída borra la más antigua (quedan 30, de la más reciente a la más antigua); las no leídas no se borran', async () => {
    for (let i = 1; i <= READ_HISTORY_KEEP; i++) {
      const n = await notifications.send({ userId, type: 'budget_threshold', title: `Umbral ${i}`, message: 'x', referenceId: `k${i}` });
      await sleep(2); // read_at distinto y creciente
      await notifications.markRead(n.id, userId);
    }
    const unread = await notifications.send({ userId, type: 'budget_threshold', title: 'Sin leer', message: 'x', referenceId: 'unread' });
    const r = await ctrl.list(user());
    expect(r.history).toHaveLength(READ_HISTORY_KEEP);
    expect(r.history![0]!.title).toBe(`Umbral ${READ_HISTORY_KEEP}`);
    expect(r.history!.at(-1)!.title).toBe('Umbral 1');
    // La del dividendo (la 31 leída hacia atrás) ya no existe; su clave enviada sí.
    expect(await prisma.scheduledNotification.count({ where: { userId, referenceId: key } })).toBe(0);
    expect(await prisma.notificationKey.count({ where: { userId, type: 'dividend_due', referenceId: key } })).toBe(1);
    expect((await expected.dueAlerts(NOW)).filter((a) => a.userId === userId)).toEqual([]); // no se reenvía
    // Las no leídas siguen; la limpieza de las 03:30 no tiene nada más que borrar de este usuario.
    expect(r.notifications.map((n) => n.id)).toEqual([unread.id]);
    await notifications.pruneHistory();
    expect(await prisma.scheduledNotification.count({ where: { userId } })).toBe(READ_HISTORY_KEEP + 1);

    // Marcar todas: la 31 (la que estaba sin leer) empuja fuera a la más antigua.
    expect(await ctrl.markAllRead(user())).toEqual({ marked: 1 });
    const h = (await ctrl.list(user())).history!;
    expect([h.length, h[0]!.id, h.some((n) => n.title === 'Umbral 1')]).toEqual([READ_HISTORY_KEEP, unread.id, false]);
  });
});
