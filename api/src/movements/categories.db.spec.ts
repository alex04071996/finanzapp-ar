import ExcelJS from 'exceljs';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AccountType,
  CreditAdjustmentKind,
  CreditAdjustmentReason,
  CycleStatus,
  DebitTxType,
  PaymentFrequency,
  PeriodStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import type { MovementDto } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../credit/transactions/transactions.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { civilToday, dateOnly } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { MovementsService } from './movements.service';
import { MovementsExportService } from './movements-export';
import { MovementCategoriesService } from './movement-categories.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-1 — categorías en débito y clasificación, contra la BD de DESARROLLO
// con un usuario desechable `zz_cat_*` (se borra al final, en cascada):
//  - registrar gasto/depósito con categoría; la que no corresponde → 400;
//  - cambiar SOLO la categoría de un movimiento bloqueado → OK, sin mover saldos;
//    cualquier otro campo (o la categoría por el PATCH normal) sigue rechazado;
//  - operaciones de varias filas: la categoría va a todas sus partes y se conserva
//    al re-enrutar por un cambio de monto;
//  - clasificación masiva con tipos mezclados (lista y filtro), dry_run, atómica;
//  - categorías derivadas del feed (rendimientos, ajustes por interés/comisión/IVA);
//  - "Sin categoría" en el filtro y la columna del Excel.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_cat_';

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

(RUN ? describe : describe.skip)('Fase 7a-1 — categorías (BD de dev)', () => {
  jest.setTimeout(90_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const movements = new MovementsService(prisma);
  const config = new InstanceConfigService(prisma, new EventEmitter2());
  const exporter = new MovementsExportService(movements, prisma, config);
  const categories = new MovementCategoriesService(prisma, movements);
  const today = dateStr(civilToday(new Date()));

  let userId = '';
  let cashId = '';
  let invId = '';
  let cardId = '';
  let closedCardId = '';

  const balances = async () =>
    (await prisma.debitAccount.findMany({ where: { userId }, orderBy: { id: 'asc' } })).map((a) => `${a.id}:${a.currentBalance.toFixed(2)}`);
  const feed = async (f: Record<string, unknown> = {}): Promise<MovementDto[]> =>
    (await movements.list(userId, { limit: 100, ...f } as never)).items;
  const byDesc = async (description: string) => (await feed({ q: description })).find((m) => m.description === description)!;
  const expense = (account_id: string, amount: number, description: string, category?: string, transaction_date = today) =>
    debitTx.create(userId, { account_id, type: 'expense', amount, description, transaction_date, category });
  const deposit = (account_id: string, amount: number, description: string, category?: string, transaction_date = today) =>
    debitTx.create(userId, { account_id, type: 'deposit', amount, description, transaction_date, category });

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } }); // restos de una corrida fallida
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo cat', type: AccountType.cash, initial_balance: 5000 })).id;
    invId = (
      await accounts.create(userId, {
        name: 'Inversión cat', type: AccountType.investment, initial_balance: 900,
        investment_config: { annual_rate: 10, payment_frequency: PaymentFrequency.daily, weekdays_only: false, cap_amount: 1000 },
      })
    ).id;
    const card = { cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 };
    cardId = (await cards.create(userId, { name: 'Tarjeta cat', ...card })).id;
    closedCardId = (await cards.create(userId, { name: 'Tarjeta cerrada cat', ...card })).id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('registrar gasto y depósito con su categoría; la que no corresponde al tipo → 400 VALIDATION_ERROR', async () => {
    const g = await expense(cashId, 10, 'cat super', 'SUPERMERCADO');
    expect(g.category).toBe('SUPERMERCADO');
    const d = await deposit(cashId, 100, 'cat nomina', 'NOMINA');
    expect(d.category).toBe('NOMINA');
    const before = await balances();
    // Ingreso en un gasto, gasto en un depósito, derivada a mano.
    expect(await rejection(expense(cashId, 1, 'x', 'NOMINA'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(deposit(cashId, 1, 'x', 'SUPERMERCADO'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(deposit(cashId, 1, 'x', 'RENDIMIENTOS'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await balances()).toEqual(before); // nada se registró
    // Feed y lista por cuenta.
    expect((await byDesc('cat super')).category).toBe('SUPERMERCADO');
    expect((await byDesc('cat nomina')).category).toBe('NOMINA');
    expect((await byDesc('cat super')).categorizable).toBe(true);
    // Editar (movimiento editable): cambiar y quitar la categoría por el PATCH normal.
    expect((await debitTx.update(userId, g.id, { category: 'TRANSPORTE' })).category).toBe('TRANSPORTE');
    expect(await rejection(debitTx.update(userId, g.id, { category: 'VENTA' }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect((await debitTx.update(userId, g.id, { category: null })).category).toBeNull();
  });

  it('la base de datos impide una categoría de ingreso en un gasto (CHECK)', async () => {
    const g = await expense(cashId, 1, 'cat check');
    await expect(
      prisma.debitTransaction.update({ where: { id: g.id }, data: { incomeCategory: 'NOMINA' } }),
    ).rejects.toThrow();
  });

  it('movimiento BLOQUEADO (periodo cerrado, ciclo cerrado, cuenta archivada): solo la categoría cambia, sin mover saldos', async () => {
    // Débito en un periodo cerrado.
    const g = await expense(cashId, 5, 'cat cerrado', undefined, '2025-02-15');
    await prisma.monthlyPeriod.create({
      data: { userId, periodMonth: 2, periodYear: 2025, status: PeriodStatus.closed, closedAt: new Date(), startDate: dateOnly(2025, 1, 1), endDate: dateOnly(2025, 1, 28) },
    });
    // Crédito en un ciclo cerrado.
    const c = await creditTx.create(userId, { card_id: closedCardId, transaction_date: today, amount: 50, description: 'cat ciclo cerrado', is_installment: false, has_cashback: false });
    await prisma.creditCycle.updateMany({ where: { cardId: closedCardId }, data: { status: CycleStatus.closed, closedAt: new Date() } });
    // Débito en una cuenta archivada.
    const arch = await accounts.create(userId, { name: 'Archivada cat', type: AccountType.cash, initial_balance: 100 });
    const ga = await expense(arch.id, 7, 'cat archivada');
    await prisma.debitAccount.update({ where: { id: arch.id }, data: { archivedAt: new Date() } });

    for (const d of ['cat cerrado', 'cat ciclo cerrado', 'cat archivada']) expect((await byDesc(d)).editable).toBe(false);
    const before = await balances();
    const cycleBefore = await prisma.creditCycle.findMany({ where: { cardId: closedCardId } });

    // Otro campo (o la categoría por el PATCH normal) → sigue rechazado.
    expect((await rejection(debitTx.update(userId, g.id, { description: 'nuevo' }))).status).toBe(403);
    expect((await rejection(debitTx.update(userId, g.id, { category: 'SUPERMERCADO' }))).status).toBe(403);
    expect((await rejection(debitTx.update(userId, ga.id, { amount: 1 }))).status).toBe(409);
    expect((await rejection(creditTx.update(userId, c.id, { description: 'nuevo' }))).status).toBeGreaterThanOrEqual(400);
    expect((await rejection(creditTx.update(userId, c.id, { category: 'VIAJES' }))).status).toBeGreaterThanOrEqual(400);

    // Solo la categoría → OK.
    expect(await categories.updateOne(userId, 'debit', g.id, 'SUPERMERCADO')).toMatchObject({ category: 'SUPERMERCADO', rows_updated: 1 });
    expect(await categories.updateOne(userId, 'credit', c.id, 'COMISIONES_INTERESES')).toMatchObject({ category: 'COMISIONES_INTERESES' });
    expect(await categories.updateOne(userId, 'debit', ga.id, 'OTROS')).toMatchObject({ category: 'OTROS' });
    expect((await byDesc('cat cerrado')).category).toBe('SUPERMERCADO');
    expect((await byDesc('cat ciclo cerrado')).category).toBe('COMISIONES_INTERESES');
    // Quitarla también.
    expect(await categories.updateOne(userId, 'debit', ga.id, null)).toMatchObject({ category: null });

    // Saldos, montos y ciclos intactos.
    expect(await balances()).toEqual(before);
    const cycleAfter = await prisma.creditCycle.findMany({ where: { cardId: closedCardId } });
    expect(cycleAfter.map((x) => [x.totalCharged.toFixed(2), x.totalPaid.toFixed(2), x.status])).toEqual(
      cycleBefore.map((x) => [x.totalCharged.toFixed(2), x.totalPaid.toFixed(2), x.status]),
    );
    const gAfter = await prisma.debitTransaction.findUniqueOrThrow({ where: { id: g.id } });
    expect([gAfter.amount.toFixed(2), gAfter.description]).toEqual(['5.00', 'cat cerrado']);

    // Tipo que no corresponde, o movimiento que no se categoriza → 400; inexistente → 404.
    expect(await rejection(categories.updateOne(userId, 'debit', g.id, 'NOMINA'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(categories.updateOne(userId, 'credit', c.id, 'REGALO'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(categories.updateOne(userId, 'debit', randomUUID(), 'OTROS'))).toEqual({ status: 404, code: 'NOT_FOUND' });
  });

  it('operación de varias filas: la categoría va a todas sus partes y se conserva al re-enrutar por monto', async () => {
    // Depósito que cruza el tope (900 + 300 > 1000) → principal + excedente.
    await deposit(invId, 300, 'cat dividido', 'VENTA');
    const rows = await prisma.debitTransaction.findMany({ where: { userId, description: 'cat dividido' } });
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.incomeCategory === 'VENTA')).toBe(true);
    // Cambiar desde la parte del excedente → ambas.
    const sub = rows.find((r) => r.accountId !== invId)!;
    expect(await categories.updateOne(userId, 'debit', sub.id, 'REGALO')).toMatchObject({ rows_updated: 2 });
    expect((await prisma.debitTransaction.findMany({ where: { userId, description: 'cat dividido' } })).every((r) => r.incomeCategory === 'REGALO')).toBe(true);
    // Gasto que drena excedente + principal, con categoría; editar el monto re-enruta.
    const g = await expense(invId, 250, 'cat drena', 'HOGAR_SERVICIOS');
    expect(await prisma.debitTransaction.count({ where: { userId, description: 'cat drena' } })).toBe(2);
    await debitTx.update(userId, g.id, { amount: 260 });
    const after = await prisma.debitTransaction.findMany({ where: { userId, description: 'cat drena' } });
    expect(after.length).toBeGreaterThanOrEqual(1);
    expect(after.every((r) => r.category === 'HOGAR_SERVICIOS')).toBe(true);
    expect((await byDesc('cat drena')).category).toBe('HOGAR_SERVICIOS');
  });

  it('categorías derivadas: rendimientos y ajustes con el banco por interés/comisión/IVA (no editables)', async () => {
    await prisma.debitTransaction.create({
      data: { userId, accountId: cashId, type: DebitTxType.interest, amount: 1, description: 'cat interes', transactionDate: dateOnly(2026, 10, 1) },
    });
    const cycle = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: CycleStatus.open } });
    const adj = (reason: CreditAdjustmentReason, note: string) =>
      prisma.creditAdjustment.create({
        data: {
          userId, cardId, cycleId: cycle.id, kind: CreditAdjustmentKind.charge, reason, amount: 3, bankBalance: 3, appBalance: 0,
          appliedCurrent: 3, note, adjustmentDate: dateOnly(2026, 10, 2),
        },
      });
    const fee = await adj(CreditAdjustmentReason.fee, 'catfee');
    await adj(CreditAdjustmentReason.bonus, 'catbonus');
    const interest = await byDesc('cat interes');
    expect([interest.category, interest.categorizable]).toEqual(['RENDIMIENTOS', false]);
    const items = await feed({ q: 'cat' });
    const feeRow = items.find((m) => m.description.includes('catfee'))!;
    const bonusRow = items.find((m) => m.description.includes('catbonus'))!;
    expect([feeRow.category, feeRow.categorizable]).toEqual(['COMISIONES_INTERESES', false]);
    expect(bonusRow.category).toBeNull();
    // Filtrar por la categoría incluye las derivadas.
    expect((await feed({ category: ['COMISIONES_INTERESES'] })).some((m) => m.id === fee.id)).toBe(true);
    expect((await feed({ category: ['RENDIMIENTOS'] })).every((m) => m.kind === 'interest')).toBe(true);
    // No se pueden cambiar.
    expect(await rejection(categories.updateOne(userId, 'credit', fee.id, 'OTROS'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(categories.updateOne(userId, 'debit', interest.id, 'NOMINA'))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('clasificación masiva con tipos mezclados: dry_run no escribe; aplica solo a lo que corresponde, en una transacción', async () => {
    const buy = await creditTx.create(userId, { card_id: cardId, transaction_date: today, amount: 20, description: 'cat masiva compra', is_installment: false, has_cashback: false });
    const g = await expense(cashId, 4, 'cat masiva gasto');
    const d = await deposit(cashId, 4, 'cat masiva deposito');
    await accounts.transfer(userId, { from_account_id: cashId, to_account_id: invId, amount: 1, transaction_date: today });
    const transfer = (await feed({ kind: ['transfer'] }))[0]!;
    const drena = await prisma.debitTransaction.findMany({ where: { userId, description: 'cat drena' } }); // operación (partes)
    const missing = randomUUID();
    const before = await balances();

    const items = [
      { source: 'credit' as const, id: buy.id },
      { source: 'debit' as const, id: g.id },
      { source: 'debit' as const, id: d.id },
      { source: 'debit' as const, id: transfer.id },
      ...drena.map((r) => ({ source: 'debit' as const, id: r.id })), // dos partes = un movimiento
      { source: 'debit' as const, id: missing },
    ];
    const dry = await categories.categorize(userId, { category: 'ENTRETENIMIENTO', items, dry_run: true });
    expect(dry).toMatchObject({ dry_run: true, updated: 3, skipped_by_reason: { wrong_kind: 1, not_categorizable: 1, not_found: 1 } });
    expect((await prisma.creditTransaction.findUniqueOrThrow({ where: { id: buy.id } })).category).toBeNull();

    const res = await categories.categorize(userId, { category: 'ENTRETENIMIENTO', items });
    expect(res.updated).toBe(3);
    expect(res.skipped).toEqual(
      expect.arrayContaining([
        { source: 'debit', id: d.id, reason: 'wrong_kind' },
        { source: 'debit', id: transfer.id, reason: 'not_categorizable' },
        { source: 'debit', id: missing, reason: 'not_found' },
      ]),
    );
    expect((await prisma.creditTransaction.findUniqueOrThrow({ where: { id: buy.id } })).category).toBe('ENTRETENIMIENTO');
    expect((await prisma.debitTransaction.findUniqueOrThrow({ where: { id: g.id } })).category).toBe('ENTRETENIMIENTO');
    expect((await prisma.debitTransaction.findMany({ where: { userId, description: 'cat drena' } })).every((r) => r.category === 'ENTRETENIMIENTO')).toBe(true);
    expect((await prisma.debitTransaction.findUniqueOrThrow({ where: { id: d.id } })).incomeCategory).toBeNull();
    expect(await balances()).toEqual(before);

    // Exactamente uno de items/filter.
    expect(await rejection(categories.categorize(userId, { category: 'OTROS' }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(await rejection(categories.categorize(userId, { category: 'RENDIMIENTOS', items }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('"Sin categoría" en el filtro y clasificación sobre lo filtrado', async () => {
    const pending = await feed({ uncategorized: true });
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every((m) => m.category === null && m.categorizable)).toBe(true);
    // Combinado con una categoría → OR.
    const both = await feed({ uncategorized: true, category: ['SUPERMERCADO'] });
    expect(both.length).toBe(pending.length + (await feed({ category: ['SUPERMERCADO'] })).length);

    // Todos los depósitos sin categoría de la cuenta de efectivo → "Otro ingreso".
    const filter = { uncategorized: true, account_id: cashId };
    const dry = await categories.categorize(userId, { category: 'OTRO_INGRESO', filter, dry_run: true });
    const deposits = (await feed(filter)).filter((m) => m.kind === 'income').length;
    expect(dry.updated).toBe(deposits);
    expect(dry.skipped_by_reason.wrong_kind).toBe((await feed(filter)).length - deposits);
    await categories.categorize(userId, { category: 'OTRO_INGRESO', filter });
    expect((await feed(filter)).some((m) => m.kind === 'income')).toBe(false);
  });

  it('Excel de movimientos: columna Categoría con las etiquetas (incluidas las de ingreso y derivadas)', async () => {
    const { buffer } = await exporter.export(userId, { q: 'cat' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    const ws = wb.getWorksheet('Movimientos')!;
    const header = (ws.getRow(1).values as unknown[]).map(String);
    const col = header.indexOf('Categoría');
    expect(col).toBeGreaterThan(0);
    const values = new Set<string>();
    ws.eachRow((r, i) => {
      if (i > 1) values.add(String(r.getCell(col).value ?? ''));
    });
    for (const label of ['Supermercado', 'Nómina', 'Rendimientos', 'Comisiones e intereses']) expect(values.has(label)).toBe(true);
  });
});
