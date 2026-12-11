import ExcelJS from 'exceljs';
import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AccountType, CreditAdjustmentKind, CreditAdjustmentReason, CycleStatus, DebitTxType, PaymentFrequency, Prisma } from '@prisma/client';
import type { MovementDto } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { TransactionsService as DebitTransactionsService } from '../debit/transactions/transactions.service';
import { CyclesService } from '../credit/cycles/cycles.service';
import { CardsService } from '../credit/cards/cards.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { dateOnly } from '../common/timezone';
import { MovementsService } from '../movements/movements.service';
import { StatsService } from './stats.service';
import { StatsExportService } from './stats-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-2 — estadísticas contra la BD de DESARROLLO con un usuario desechable
// `zz_stats_*` (se borra al final, en cascada). Mes analizado: 2026-03; hay
// gasto en 2026-01 y 2026-02 (promedio con los meses que existen) y nada antes.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_stats_';
const D = (v: string | number) => new Prisma.Decimal(v);
const sum = (xs: string[]) => xs.reduce((a, b) => a.plus(D(b)), D(0)).toFixed(2);

(RUN ? describe : describe.skip)('Fase 7a-2 — estadísticas (BD de dev)', () => {
  jest.setTimeout(90_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const debitTx = new DebitTransactionsService(prisma, accounts);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const config = new InstanceConfigService(prisma, new EventEmitter2());
  const stats = new StatsService(prisma);
  const exporter = new StatsExportService(stats, config);
  let userId = '';
  let cashId = '';
  let invId = '';
  let cardId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    // Fase 13-1: los huecos conocidos son dato de cada usuario (stats_known_gaps).
    await prisma.statsKnownGap.create({ data: { userId, fromMonth: '2026-06', toMonth: '2026-07', message: 'Faltan los movimientos de una cuenta cerrada.' } });
    cashId = (await accounts.create(userId, { name: 'Efectivo stats', type: AccountType.cash, initial_balance: 10000 })).id;
    const otherId = (await accounts.create(userId, { name: 'Destino stats', type: AccountType.cash, initial_balance: 0 })).id;
    invId = (
      await accounts.create(userId, {
        name: 'Inversión stats', type: AccountType.investment, initial_balance: 900,
        investment_config: { annual_rate: 10, payment_frequency: PaymentFrequency.daily, weekdays_only: false, cap_amount: 1000 },
      })
    ).id;
    cardId = (await cards.create(userId, { name: 'Tarjeta stats', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 })).id;
    const cycle = await prisma.creditCycle.findFirstOrThrow({ where: { cardId, status: CycleStatus.open } });
    const buy = (date: Date, amount: number, extra: Partial<Prisma.CreditTransactionUncheckedCreateInput> = {}) =>
      prisma.creditTransaction.create({
        data: { userId, cardId, cycleId: cycle.id, amount, description: 'compra stats', transactionDate: date, ...extra },
      });
    const adj = (date: Date, reason: CreditAdjustmentReason, kind: CreditAdjustmentKind, amount: number) =>
      prisma.creditAdjustment.create({
        data: { userId, cardId, cycleId: cycle.id, kind, reason, amount, bankBalance: 0, appBalance: 0, adjustmentDate: date },
      });

    // Meses previos (para mes anterior y promedio): enero 100, febrero 200 (+ depósito que crea el excedente).
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 100, description: 'ene', transaction_date: '2026-01-15', category: 'SUPERMERCADO' });
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 200, description: 'feb', transaction_date: '2026-02-15', category: 'SUPERMERCADO' });
    await debitTx.create(userId, { account_id: invId, type: 'deposit', amount: 300, description: 'cruza tope', transaction_date: '2026-02-20' });

    // ── Marzo 2026 ──
    // Compra a 12 meses (cuenta COMPLETA en su mes) y compra sin categoría con 5 % de cashback.
    await buy(dateOnly(2026, 2, 3), 1200, {
      category: 'TECNOLOGIA', isInstallment: true, totalInstallments: 12, installmentsRemaining: 12, installmentAmount: 100,
    });
    await buy(dateOnly(2026, 2, 4), 100, { hasCashback: true, cashbackPercentage: 5, cashbackAmount: 5 });
    // Gasto de débito y gasto que drena excedente (200) + principal (50): dos filas, una operación.
    await debitTx.create(userId, { account_id: cashId, type: 'expense', amount: 300, description: 'súper mar', transaction_date: '2026-03-05', category: 'SUPERMERCADO' });
    await debitTx.create(userId, { account_id: invId, type: 'expense', amount: 250, description: 'viaje', transaction_date: '2026-03-06', category: 'VIAJES' });
    // Ingresos: nómina y rendimiento.
    await debitTx.create(userId, { account_id: cashId, type: 'deposit', amount: 1000, description: 'nómina', transaction_date: '2026-03-15', category: 'NOMINA' });
    await prisma.debitTransaction.create({
      data: { userId, accountId: cashId, type: DebitTxType.interest, amount: 10, description: 'interés', transactionDate: dateOnly(2026, 2, 20) },
    });
    // NO cuentan: traspaso, pago de tarjeta, ajuste por bonificación.
    await accounts.transfer(userId, { from_account_id: cashId, to_account_id: otherId, amount: 50, transaction_date: '2026-03-10' });
    await prisma.debitTransaction.create({
      data: { userId, accountId: cashId, type: DebitTxType.credit_payment, amount: 400, description: 'pago', transactionDate: dateOnly(2026, 2, 25), creditCardId: cardId },
    });
    await adj(dateOnly(2026, 2, 26), CreditAdjustmentReason.bonus, CreditAdjustmentKind.charge, 7);
    // SÍ cuentan: interés (cargo +20) y comisión abonada (−5) → 15 en "Comisiones e intereses".
    await adj(dateOnly(2026, 2, 27), CreditAdjustmentReason.interest, CreditAdjustmentKind.charge, 20);
    await adj(dateOnly(2026, 2, 28), CreditAdjustmentReason.fee, CreditAdjustmentKind.credit, 5);
    // Tarjeta archivada: su historial SÍ cuenta.
    await prisma.creditCard.update({ where: { id: cardId }, data: { archivedAt: new Date() } });
  });

  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('totales del mes con las definiciones (compra a meses completa; pagos, traspasos y bonificación fuera)', async () => {
    const m = await stats.month(userId, '2026-03');
    // 1200 + 100 + 300 + 250 + (20 − 5) = 1865
    expect(m.totals).toEqual({
      expense: '1865.00',
      income: '1010.00',
      savings: '-855.00',
      savings_rate: '-84.65',
      credit_expense: '1315.00',
      debit_expense: '550.00',
      cashback: '5.00',
    });
    const cat = Object.fromEntries(m.categories.map((c) => [c.category, c.amount]));
    expect(cat).toEqual({
      TECNOLOGIA: '1200.00', SUPERMERCADO: '300.00', VIAJES: '250.00', NONE: '100.00', COMISIONES_INTERESES: '15.00',
    });
    expect(m.income_categories.map((c) => [c.category, c.amount])).toEqual([['NOMINA', '1000.00'], ['RENDIMIENTOS', '10.00']]);
    expect(m.quality.uncategorized_amount).toBe('100.00');
    expect(m.quality.uncategorized_share).toBe('5.36');
    expect(m.first_month).toBe('2026-01');
  });

  it('la suma de las categorías = total del mes (y los % suman ~100)', async () => {
    for (const month of ['2026-01', '2026-02', '2026-03']) {
      const m = await stats.month(userId, month);
      expect(sum(m.categories.map((c) => c.amount))).toBe(m.totals.expense);
      expect(sum(m.income_categories.map((c) => c.amount))).toBe(m.totals.income);
    }
    const m = await stats.month(userId, '2026-03');
    expect(Math.abs(Number(sum(m.categories.map((c) => c.share))) - 100)).toBeLessThan(0.05);
  });

  it('variaciones: mes anterior y promedio de los meses previos QUE EXISTEN (enero y febrero)', async () => {
    const m = await stats.month(userId, '2026-03');
    expect(m.expense_prev).toEqual({ amount: '200.00', delta: '1665.00', delta_pct: '832.50' });
    expect(m.expense_avg3).toEqual({ amount: '150.00', delta: '1715.00', delta_pct: '1143.33', months: 2 });
    const sup = m.categories.find((c) => c.category === 'SUPERMERCADO')!;
    expect(sup.prev).toEqual({ amount: '200.00', delta: '100.00', delta_pct: '50.00' });
    expect(sup.avg3.amount).toBe('150.00');
    const tec = m.categories.find((c) => c.category === 'TECNOLOGIA')!;
    expect(tec.prev).toEqual({ amount: '0.00', delta: '1200.00', delta_pct: null }); // referencia 0 → sin %
    // Primer mes con datos: sin mes anterior ni promedio.
    const ene = await stats.month(userId, '2026-01');
    expect(ene.expense_prev.amount).toBeNull();
    expect(ene.expense_avg3).toEqual({ amount: null, delta: null, delta_pct: null, months: 0 });
  });

  it('el total del mes coincide con el feed de movimientos aplicando las mismas reglas', async () => {
    const items: MovementDto[] = (await movements.list(userId, { from: '2026-03-01', to: '2026-03-31', limit: 100 } as never)).items;
    let expense = D(0);
    let income = D(0);
    for (const x of items) {
      if (x.kind === 'expense') expense = expense.plus(x.amount);
      if (x.kind === 'adjustment' && x.category === 'COMISIONES_INTERESES') expense = expense.plus(D(x.amount).times(x.flow === 'out' ? 1 : -1));
      if (x.kind === 'income' || x.kind === 'interest') income = income.plus(x.amount);
    }
    const m = await stats.month(userId, '2026-03');
    expect(expense.toFixed(2)).toBe(m.totals.expense);
    expect(income.toFixed(2)).toBe(m.totals.income);
    // Y por categoría: lo que el feed filtra por categoría = el renglón de la estadística.
    const viajes = (await movements.list(userId, { from: '2026-03-01', to: '2026-03-31', category: ['VIAJES'], limit: 100 } as never)).items;
    expect(sum(viajes.map((x) => x.amount))).toBe('250.00');
  });

  it('tendencia: la suma de las 5 principales + Otras = gasto de cada mes; huecos conocidos marcados', async () => {
    const t = await stats.trend(userId, '2026-03', 3);
    expect(t.points.map((p) => [p.month, p.expense])).toEqual([['2026-01', '100.00'], ['2026-02', '200.00'], ['2026-03', '1865.00']]);
    expect(t.top_categories[0]).toBe('TECNOLOGIA');
    expect(t.top_categories.length).toBe(5);
    t.points.forEach((p, i) => expect(sum(t.by_category.map((s) => s.values[i]!))).toBe(p.expense));
    const t2 = await stats.trend(userId, '2026-07', 2);
    expect(t2.points.every((p) => p.has_gap)).toBe(true);
    expect(t2.gaps.length).toBe(1);
  });

  it('mes futuro → 400 VALIDATION_ERROR', async () => {
    try {
      await stats.month(userId, '2999-01');
      throw new Error('no lanzó');
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect(((e as HttpException).getResponse() as { code: string }).code).toBe('VALIDATION_ERROR');
    }
  });

  it('Excel: hojas Mes, Tendencia y Calidad con las cifras', async () => {
    const { buffer, filename } = await exporter.export(userId, '2026-03');
    expect(filename).toBe('estadisticas_2026-03.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Mes', 'Tendencia', 'Calidad']);
    const mes = wb.getWorksheet('Mes')!;
    expect(String(mes.getRow(2).getCell(1).value)).toBe('Tecnología');
    expect(Number(mes.getRow(2).getCell(2).value)).toBe(1200);
    const total = mes.getRow(mes.rowCount).getCell(2).value as { result: number };
    expect(Number(total.result)).toBe(1865);
  });
});
