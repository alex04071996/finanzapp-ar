import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, PaymentFrequency } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { CreateRecurringTemplateRequest } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MovementsService } from '../movements/movements.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { parseCivilDateOnly } from '../common/timezone';
import { RecurringOccurrencesService } from './recurring-occurrences.service';
import { RecurringTemplatesService } from './recurring-templates.service';
import { RECURRING_SOURCE_ARCHIVED, type RecurringSourceArchived } from './recurring.events';
import type { CreateRecurringTemplateDto } from './dto/template.dto';
import { TEMPLATE_INCLUDE } from './recurring.serializers';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-1 — motor de recurrentes contra la BD de DESARROLLO con un usuario
// desechable `zz_rec_*` (se borra al final, en cascada). El "hoy" de cada paso
// se fija con el parámetro `now` de los servicios.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_rec_';
const at = (d: string) => new Date(`${d}T18:00:00Z`); // mediodía en UTC-6
const D = (d: string) => parseCivilDateOnly(d);

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const r = e.getResponse() as { code?: string };
    return { status: e.getStatus(), code: typeof r === 'object' ? r.code : undefined };
  }
  throw new Error('no lanzó');
}

(RUN ? describe : describe.skip)('Fase 8a-1 — recurrentes (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles, events);
  const creditTx = new CreditTransactionsService(prisma);
  const notifications = new NotificationsService(prisma);
  const movements = new MovementsService(prisma);
  const idem = new IdempotencyService(prisma);
  const occ = new RecurringOccurrencesService(prisma, notifications, debitTx, creditTx, accounts);
  const tpl = new RecurringTemplatesService(prisma, notifications, occ);
  events.on(RECURRING_SOURCE_ARCHIVED, (e: RecurringSourceArchived) => tpl.onSourceArchived(e));

  let userId = '';
  let cashId = '';
  let otherId = '';
  let invId = '';
  let cardId = '';

  const base = (over: Partial<CreateRecurringTemplateRequest>): CreateRecurringTemplateDto =>
    ({
      kind: 'debit_expense', account_id: cashId, description: 'rec', amount: 100, frequency: 'monthly',
      start_date: '2026-01-15', end_type: 'none', mode: 'confirm', ...over,
    }) as CreateRecurringTemplateDto;
  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const occOf = (templateId: string, date: string) =>
    prisma.recurringOccurrence.findUniqueOrThrow({ where: { templateId_dueDate: { templateId, dueDate: D(date) } } });
  const linkedDebit = (occurrenceId: string) => prisma.debitTransaction.findMany({ where: { recurringOccurrenceId: occurrenceId } });

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo rec', type: AccountType.cash, initial_balance: 5000 })).id;
    otherId = (await accounts.create(userId, { name: 'Destino rec', type: AccountType.cash, initial_balance: 0 })).id;
    invId = (
      await accounts.create(userId, {
        name: 'Inversión rec', type: AccountType.investment, initial_balance: 900,
        investment_config: { annual_rate: 10, payment_frequency: PaymentFrequency.daily, weekdays_only: false, cap_amount: 1000 },
      })
    ).id;
    cardId = (await cards.create(userId, { name: 'Tarjeta rec', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 })).id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('crear: valida por tipo (auto exige monto fijo, traspaso con cuentas distintas, categoría del tipo)', async () => {
    expect(await rejection(tpl.create(userId, base({ amount: null, mode: 'auto' }), at('2026-01-10')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(tpl.create(userId, base({ kind: 'transfer', to_account_id: cashId }), at('2026-01-10')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(tpl.create(userId, base({ kind: 'debit_deposit', category: 'SUPERMERCADO' }), at('2026-01-10')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(tpl.create(userId, base({ frequency: 'every_n_months' }), at('2026-01-10')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(tpl.create(userId, base({ account_id: randomUUID() }), at('2026-01-10')))).toEqual({ status: 404, code: 'NOT_FOUND' });
  });

  it('recuperación tras días sin correr el job; correrlo de nuevo no duplica', async () => {
    const t = await tpl.create(userId, base({ description: 'semanal', frequency: 'weekly', start_date: '2026-01-15' }), at('2026-01-10'));
    expect(await prisma.recurringOccurrence.count({ where: { templateId: t.id } })).toBe(0); // aún no llega el inicio
    const row = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: t.id }, include: TEMPLATE_INCLUDE });
    // El job no corrió del 10-ene al 5-feb: recupera 15, 22, 29-ene y 5-feb.
    const r = await occ.generateTemplate(row, D('2026-02-05'));
    expect(r.created).toBe(4);
    const again = await occ.generateTemplate(
      await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: t.id }, include: TEMPLATE_INCLUDE }),
      D('2026-02-05'),
    );
    expect(again.created).toBe(0);
    expect((await prisma.recurringOccurrence.findMany({ where: { templateId: t.id }, orderBy: { dueDate: 'asc' } })).map((o) => o.dueDate.toISOString().slice(0, 10))).toEqual([
      '2026-01-15', '2026-01-22', '2026-01-29', '2026-02-05',
    ]);
    // Nada se registró solo (modo confirmar).
    expect(await prisma.debitTransaction.count({ where: { recurringOccurrence: { templateId: t.id } } })).toBe(0);
    const pending = await occ.pending(userId, at('2026-02-05'));
    expect(pending.filter((p) => p.template_id === t.id).length).toBe(4);
    await tpl.remove(userId, t.id); // limpia: archiva y omite sus pendientes
    expect(await prisma.recurringOccurrence.count({ where: { templateId: t.id, status: 'por_confirmar' } })).toBe(0);
  });

  it('automático con los servicios reales: depósito que cruza el tope (2 partes), compra con cashback y traspaso', async () => {
    // Depósito automático de 300 en una inversión con tope 1000 (saldo 900) → 100 principal + 200 excedente.
    const dep = await tpl.create(userId, base({ kind: 'debit_deposit', account_id: invId, description: 'nómina auto', amount: 300, mode: 'auto', start_date: '2026-11-20', category: 'NOMINA' }), at('2026-11-20'));
    const o1 = await occOf(dep.id, '2026-11-20');
    expect(o1.status).toBe('registrada_auto');
    const rows = await linkedDebit(o1.id);
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.incomeCategory === 'NOMINA' && r.type === 'deposit')).toBe(true);
    // Compra automática con 5 % de cashback.
    const cashbackBefore = (await prisma.creditCard.findUniqueOrThrow({ where: { id: cardId } })).cashbackBalance;
    const buy = await tpl.create(userId, base({ kind: 'credit_purchase', card_id: cardId, account_id: undefined, description: 'streaming', amount: 200, mode: 'auto', start_date: '2026-11-20', category: 'SUSCRIPCIONES', cashback_percentage: 5 }), at('2026-11-20'));
    const o2 = await occOf(buy.id, '2026-11-20');
    const purchase = await prisma.creditTransaction.findFirstOrThrow({ where: { recurringOccurrenceId: o2.id } });
    expect([purchase.amount.toFixed(2), purchase.category, purchase.cashbackAmount?.toFixed(2)]).toEqual(['200.00', 'SUSCRIPCIONES', '10.00']);
    expect((await prisma.creditCard.findUniqueOrThrow({ where: { id: cardId } })).cashbackBalance.minus(cashbackBefore).toFixed(2)).toBe('10.00');
    // Traspaso automático: ambas filas vinculadas.
    const before = await balance(otherId);
    const tr = await tpl.create(userId, base({ kind: 'transfer', to_account_id: otherId, description: 'ahorro', amount: 50, mode: 'auto', start_date: '2026-11-20' }), at('2026-11-20'));
    const o3 = await occOf(tr.id, '2026-11-20');
    expect((await linkedDebit(o3.id)).map((r) => r.type).sort()).toEqual(['transfer_in', 'transfer_out']);
    expect(Number(await balance(otherId)) - Number(before)).toBe(50);
    // El feed lo muestra vinculado a su plantilla.
    const feed = (await movements.list(userId, { from: '2026-11-20', to: '2026-11-20', limit: 50 } as never)).items;
    expect(feed.find((m) => m.description === 'streaming')?.recurring).toEqual({
      template_id: buy.id, occurrence_id: o2.id, description: 'streaming', due_date: '2026-11-20',
    });
  });

  it('automático que falla (saldo insuficiente) → queda por confirmar con el motivo y crea una alerta', async () => {
    const t = await tpl.create(userId, base({ account_id: otherId, description: 'renta grande', amount: 999999, mode: 'auto', start_date: '2026-11-21' }), at('2026-11-21'));
    const o = await occOf(t.id, '2026-11-21');
    expect([o.status, o.failureCode]).toEqual(['por_confirmar', 'INSUFFICIENT_FUNDS']);
    expect(await linkedDebit(o.id)).toEqual([]);
    const alert = await prisma.scheduledNotification.findFirst({ where: { userId, type: 'recurring_auto_failed', referenceId: t.id } });
    expect(alert?.message).toContain('Quedó por confirmar');
    // Corre de nuevo el job: no reintenta solo ni duplica la alerta.
    const row = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: t.id }, include: TEMPLATE_INCLUDE });
    await occ.generateTemplate(row, D('2026-11-21'));
    expect(await prisma.scheduledNotification.count({ where: { userId, type: 'recurring_auto_failed', referenceId: t.id } })).toBe(1);
    // Se puede confirmar con otro monto.
    const r = await occ.confirm(userId, t.id, '2026-11-21', { amount: 10 }, undefined, at('2026-11-21'));
    expect([r.occurrence.status, r.occurrence.amount, r.occurrence.failure]).toEqual(['confirmada', '10.00', null]);
  });

  it('confirmar: variable exige monto; fecha editable; la segunda confirmación → 409 ALREADY_CONFIRMED sin duplicar', async () => {
    const luz = await tpl.create(userId, base({ description: 'luz', amount: null, frequency: 'bimonthly', start_date: '2026-09-30', category: 'HOGAR_SERVICIOS' }), at('2026-11-25'));
    // 30-sep, 30-nov: la de noviembre (futura, ≤ 60 días) se puede confirmar por adelantado.
    expect(await rejection(occ.confirm(userId, luz.id, '2026-11-30', {}, undefined, at('2026-11-25')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(occ.confirm(userId, luz.id, '2026-11-29', { amount: 1 }, undefined, at('2026-11-25')))).toEqual({ status: 400, code: 'VALIDATION_ERROR' }); // no es fecha de la regla
    const before = await balance(cashId);
    const r = await occ.confirm(userId, luz.id, '2026-11-30', { amount: 432.1, date: '2026-11-24' }, undefined, at('2026-11-25'));
    expect([r.occurrence.status, r.occurrence.amount, r.occurrence.movement_date, r.occurrence.due_date]).toEqual(['confirmada', '432.10', '2026-11-24', '2026-11-30']);
    expect(r.occurrence.movement?.source).toBe('debit');
    const tx = await prisma.debitTransaction.findUniqueOrThrow({ where: { id: r.occurrence.movement!.id } });
    expect([tx.amount.toFixed(2), tx.transactionDate.toISOString().slice(0, 10), tx.category]).toEqual(['432.10', '2026-11-24', 'HOGAR_SERVICIOS']);
    expect((Number(before) - Number(await balance(cashId))).toFixed(2)).toBe('432.10');
    // Segunda confirmación → 409; sigue habiendo UN movimiento.
    expect(await rejection(occ.confirm(userId, luz.id, '2026-11-30', { amount: 1 }, undefined, at('2026-11-25')))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });
    expect(await rejection(occ.skip(userId, luz.id, '2026-11-30', undefined, at('2026-11-25')))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });
    expect((await linkedDebit(r.occurrence.id)).length).toBe(1);
    // Estadísticas de la variable.
    const det = await tpl.detail(userId, luz.id, at('2026-11-25'));
    expect(det.variable_stats).toEqual({ count: 1, last: '432.10', avg_last_6: '432.10', min: '432.10', max: '432.10' });
  });

  it('confirmaciones simultáneas → un solo movimiento; con la misma Idempotency-Key → misma respuesta', async () => {
    const t = await tpl.create(userId, base({ description: 'internet', amount: 399, start_date: '2026-11-25' }), at('2026-11-25'));
    const results = await Promise.allSettled([1, 2, 3].map(() => occ.confirm(userId, t.id, '2026-11-25', {}, undefined, at('2026-11-25'))));
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
    for (const r of results) if (r.status === 'rejected') expect(((r.reason as HttpException).getResponse() as { code: string }).code).toBe('ALREADY_CONFIRMED');
    const o = await occOf(t.id, '2026-11-25');
    expect((await linkedDebit(o.id)).length).toBe(1);

    // Idempotency-Key (cola del móvil): la repetición devuelve la misma respuesta.
    const t2 = await tpl.create(userId, base({ description: 'gym', amount: 500, start_date: '2026-11-25' }), at('2026-11-25'));
    const key = randomUUID();
    const path = `/api/recurring/templates/${t2.id}/occurrences/2026-11-25/confirm`;
    const req = { method: 'POST', originalUrl: path, body: {}, headers: { 'idempotency-key': key } };
    const res = { status: () => res, setHeader: () => res } as never;
    const a = await idem.execute(userId, req, res, (s) => occ.confirm(userId, t2.id, '2026-11-25', {}, s, at('2026-11-25')));
    const b = await idem.execute(userId, req, res, (s) => occ.confirm(userId, t2.id, '2026-11-25', {}, s, at('2026-11-25')));
    expect(b).toEqual(JSON.parse(JSON.stringify(a)));
    expect((await linkedDebit((await occOf(t2.id, '2026-11-25')).id)).length).toBe(1);
  });

  it('omitir; el vínculo se conserva al editar el monto (re-enrutado por tope)', async () => {
    const t = await tpl.create(userId, base({ description: 'cine', amount: 80, start_date: '2026-11-25' }), at('2026-11-25'));
    const s = await occ.skip(userId, t.id, '2026-11-25', undefined, at('2026-11-25'));
    expect([s.occurrence.status, s.occurrence.movement]).toEqual(['omitida', null]);
    expect(await rejection(occ.confirm(userId, t.id, '2026-11-25', {}, undefined, at('2026-11-25')))).toEqual({ status: 409, code: 'ALREADY_CONFIRMED' });

    // Gasto confirmado que drena excedente + principal; editar el monto re-enruta y conserva el vínculo.
    const g = await tpl.create(userId, base({ account_id: invId, description: 'viaje', amount: 250, start_date: '2026-11-25', category: 'VIAJES' }), at('2026-11-25'));
    const r = await occ.confirm(userId, g.id, '2026-11-25', {}, undefined, at('2026-11-25'));
    expect((await linkedDebit(r.occurrence.id)).length).toBe(2);
    await debitTx.update(userId, r.occurrence.movement!.id, { amount: 260 });
    const after = await linkedDebit(r.occurrence.id);
    expect(after.length).toBeGreaterThanOrEqual(1);
    expect(after.reduce((a, x) => a + Number(x.amount), 0)).toBe(260);
  });

  it('archivar la cuenta o la tarjeta pausa sus plantillas con alerta; reanudar exige otra cuenta', async () => {
    const acc = (await accounts.create(userId, { name: 'Para archivar', type: AccountType.cash, initial_balance: 0 })).id;
    const t = await tpl.create(userId, base({ account_id: acc, description: 'predial', start_date: '2026-12-01' }), at('2026-11-25'));
    await accounts.remove(userId, acc);
    const paused = await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: t.id } });
    expect([paused.status, paused.pausedReason]).toEqual(['paused', '"Para archivar" se archivó']);
    expect(await prisma.scheduledNotification.count({ where: { userId, type: 'recurring_paused', referenceId: t.id } })).toBe(1);
    expect(await rejection(tpl.resume(userId, t.id, at('2026-11-25')))).toEqual({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    expect(await rejection(occ.confirm(userId, t.id, '2026-12-01', {}, undefined, at('2026-11-25')))).toEqual({ status: 409, code: 'TEMPLATE_PAUSED' });
    await tpl.update(userId, t.id, { account_id: cashId }, at('2026-11-25'));
    expect((await tpl.resume(userId, t.id, at('2026-11-25'))).status).toBe('active');

    const card2 = (await cards.create(userId, { name: 'Tarjeta a archivar', cut_off_day: 5, payment_due_day: 25, reminder_days_before: 2 })).id;
    const tc = await tpl.create(userId, base({ kind: 'credit_purchase', card_id: card2, account_id: undefined, description: 'app', start_date: '2026-12-02' }), at('2026-11-25'));
    await cards.remove(userId, card2);
    expect((await prisma.recurringTemplate.findUniqueOrThrow({ where: { id: tc.id } })).status).toBe('paused');
  });

  it('calendario de avisos: fechas por confirmar de los próximos días (no las automáticas)', async () => {
    const t = await tpl.create(userId, base({ description: 'renta aviso', amount: 7000, start_date: '2026-12-03' }), at('2026-11-25'));
    const evts = await occ.scheduleEvents(userId, D('2026-11-25'), 60, (d) => `$${d.toFixed(2)}`);
    const mine = evts.filter((e) => e.target.id === t.id);
    expect(mine.map((e) => [e.date, e.type, e.target])).toEqual([
      ['2026-12-03', 'recurring_due', { screen: 'recurring', id: t.id, date: '2026-12-03' }],
      ['2027-01-03', 'recurring_due', { screen: 'recurring', id: t.id, date: '2027-01-03' }],
    ]);
    expect(evts.some((e) => e.title.includes('streaming'))).toBe(false); // automática
  });
});
