import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, DebitTxType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecurringSuggestionsService } from './recurring-suggestions.service';
import { RecurringSuggestionsController } from './recurring-suggestions.controller';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-3 — recurrentes detectados contra la BD de DESARROLLO (usuario `zz_suggest_*`).
// Casos del plan con el servicio real: sugerencia mensual de 219; traspasos, pagos de tarjeta
// y lo ligado (recurrente, trabajo, inversión…) nunca se sugieren; descartada no vuelve;
// ya existente como plantilla → nada; aceptar NO crea la plantilla; una sola alerta agrupada.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_suggest_';
const NOW = new Date('2026-12-05T18:00:00.000Z'); // 05/12/2026 12:00 en UTC-6
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

(RUN ? describe : describe.skip)('Fase 12-3 — recurrentes detectados (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const accounts = new AccountsService(prisma, new PeriodsService(prisma), events);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const notifications = new NotificationsService(prisma);
  const service = new RecurringSuggestionsService(prisma, notifications);
  const ctrl = new RecurringSuggestionsController(service);
  const user = () => ({ id: userId }) as never;
  let userId = '';
  let acc = '';
  let other = '';
  let card = '';

  // Movimientos directos (la detección solo lee; los saldos no importan aquí).
  const debit = (date: string, amount: number, description: string, extra: Partial<Prisma.DebitTransactionUncheckedCreateInput> = {}) =>
    prisma.debitTransaction.create({ data: { userId, accountId: acc, type: DebitTxType.expense, amount, description, transactionDate: day(date), ...extra } });
  const monthly = async (description: string, amount: number, extra: Partial<Prisma.DebitTransactionUncheckedCreateInput> = {}) => {
    for (const d of ['2026-09-10', '2026-10-10', '2026-11-10']) await debit(d, amount, description, extra);
  };
  const alerts = () => prisma.scheduledNotification.findMany({ where: { userId, type: 'recurring_suggestions' }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    acc = (await accounts.create(userId, { name: 'Nómina sug', type: AccountType.cash, initial_balance: 50000 })).id;
    other = (await accounts.create(userId, { name: 'Ahorro sug', type: AccountType.cash, initial_balance: 0 })).id;
    card = (await cards.create(userId, { name: 'Oro sug', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 })).id;
    const cycle = (await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card } })).id;

    await monthly('NETFLIX.COM folio 1001', 219, { category: 'SUSCRIPCIONES' }); // → sugerencia
    await monthly('Gimnasio', 450); // → sugerencia (se descartará)
    await monthly('Predial', 300); // → ya existe como plantilla
    // Nunca: traspasos, pagos de tarjeta, rendimientos y lo ligado a una recurrente.
    for (const d of ['2026-09-01', '2026-10-01', '2026-11-01']) {
      await debit(d, 1000, 'Ahorro mensual', { type: DebitTxType.transfer_out, transferCounterpartId: other });
      await debit(d, 2500, 'Pago tarjeta Oro', { type: DebitTxType.credit_payment, creditCardId: card });
      await debit(d, 80, 'Rendimiento mensual', { type: DebitTxType.interest });
    }
    const tpl = await prisma.recurringTemplate.create({ data: { userId, kind: 'debit_expense', description: 'Internet', frequency: 'monthly', startDate: day('2026-09-05'), accountId: acc, amount: 599 } });
    for (const d of ['2026-09-05', '2026-10-05', '2026-11-05']) {
      const occ = await prisma.recurringOccurrence.create({ data: { userId, templateId: tpl.id, dueDate: day(d), status: 'confirmada' } });
      await debit(d, 599, 'Internet hogar', { recurringOccurrenceId: occ.id });
    }
    await prisma.recurringTemplate.create({ data: { userId, kind: 'debit_expense', description: 'PREDIAL', frequency: 'monthly', startDate: day('2026-12-10'), accountId: acc, amount: 300 } });
    // Compra mensual con tarjeta → sugerencia de compra.
    for (const d of ['2026-09-20', '2026-10-20', '2026-11-20']) {
      await prisma.creditTransaction.create({ data: { userId, cardId: card, cycleId: cycle, amount: 99, description: `SPOTIFY*${d.replace(/-/g, '')}`, transactionDate: day(d) } });
    }
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('detecta solo lo repetido sin vínculo: Netflix 219, Gimnasio 450 y Spotify (tarjeta); una alerta agrupada', async () => {
    const r = await service.scan(userId, NOW);
    expect(r.new_count).toBe(3);
    expect(r.suggestions.map((s) => [s.description, s.amount, s.frequency, s.source, s.direction]).sort()).toEqual([
      ['Gimnasio', '450.00', 'monthly', 'debit', 'expense'],
      ['NETFLIX.COM folio 1001', '219.00', 'monthly', 'debit', 'expense'],
      ['SPOTIFY*20261120', '99.00', 'monthly', 'credit', 'expense'],
    ]);
    const netflix = r.suggestions.find((s) => s.amount === '219.00')!;
    expect([netflix.next_date, netflix.account?.name, netflix.category, netflix.occurrences.length]).toEqual(['2026-12-10', 'Nómina sug', 'SUSCRIPCIONES', 3]);
    expect(r.last_scan_at).toBe(NOW.toISOString());
    const a = await alerts();
    expect(a.map((n) => [n.title, n.readAt])).toEqual([['Hay 3 recurrentes sugeridas', null]]);
  });

  it('otra búsqueda sin novedades: mismas sugerencias, sin alerta nueva', async () => {
    const r = await ctrl.list(user());
    const again = await service.scan(userId, new Date(NOW.getTime() + 60_000));
    expect(again.new_count).toBe(0);
    expect(again.suggestions.map((s) => s.id).sort()).toEqual(r.suggestions.map((s) => s.id).sort());
    expect(await alerts()).toHaveLength(1);
  });

  it('aceptar devuelve el prellenado y NO crea la plantilla', async () => {
    const before = await prisma.recurringTemplate.count({ where: { userId } });
    const netflix = (await ctrl.list(user())).suggestions.find((s) => s.amount === '219.00')!;
    const { template } = await ctrl.template(user(), netflix.id);
    expect(template).toEqual({
      kind: 'debit_expense', account_id: acc, description: 'NETFLIX.COM folio 1001', amount: 219, category: 'SUSCRIPCIONES',
      frequency: 'monthly', start_date: '2026-12-10', end_type: 'none', mode: 'confirm',
    });
    const spotify = (await ctrl.list(user())).suggestions.find((s) => s.source === 'credit')!;
    expect((await ctrl.template(user(), spotify.id)).template).toMatchObject({ kind: 'credit_purchase', card_id: card, amount: 99 });
    expect(await prisma.recurringTemplate.count({ where: { userId } })).toBe(before);
    // Al crear la plantilla (el usuario guarda el formulario), la sugerencia deja de salir.
    await prisma.recurringTemplate.create({ data: { userId, kind: 'debit_expense', description: 'Netflix.com', frequency: 'monthly', startDate: day('2026-12-10'), accountId: acc, amount: 219 } });
    expect((await ctrl.list(user())).suggestions.map((s) => s.description)).not.toContain('NETFLIX.COM folio 1001');
  });

  it('descartada no vuelve tras otra búsqueda (ni avisa)', async () => {
    const gym = (await ctrl.list(user())).suggestions.find((s) => s.description === 'Gimnasio')!;
    expect(await ctrl.dismiss(user(), gym.id)).toEqual({ id: gym.id, dismissed: true });
    expect(await ctrl.dismiss(user(), gym.id)).toEqual({ id: gym.id, dismissed: true }); // idempotente
    const r = await service.scan(userId, new Date(NOW.getTime() + 120_000));
    expect(r.new_count).toBe(0);
    expect(r.suggestions.map((s) => s.description)).toEqual(['SPOTIFY*20261120']);
    expect((await prisma.recurringSuggestion.findUniqueOrThrow({ where: { id: gym.id } })).status).toBe('dismissed');
    expect(await alerts()).toHaveLength(1);
  });

  it('una sugerencia nueva → una alerta; la anterior sin leer pasa al historial', async () => {
    for (const d of ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28']) await debit(d, 120, 'Lavandería Sol');
    const r = await service.scan(userId, new Date(NOW.getTime() + 180_000));
    expect([r.new_count, r.suggestions.find((s) => s.description === 'Lavandería Sol')?.frequency]).toEqual([1, 'weekly']);
    const a = await alerts();
    expect(a.map((n) => [n.title, n.readAt === null])).toEqual([['Hay 3 recurrentes sugeridas', false], ['Hay 2 recurrentes sugeridas', true]]);
  });

  it('de otro usuario o inexistente → 404', async () => {
    const status = async (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof HttpException ? e.getStatus() : -1));
    expect(await status(ctrl.dismiss({ id: '00000000-0000-0000-0000-000000000000' } as never, (await ctrl.list(user())).suggestions[0]!.id))).toBe(404);
    expect(await status(ctrl.template(user(), '00000000-0000-0000-0000-000000000000'))).toBe(404);
  });
});
