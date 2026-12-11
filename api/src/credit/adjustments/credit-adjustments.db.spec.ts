import ExcelJS from 'exceljs';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { CycleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { PeriodsService } from '../../debit/periods/periods.service';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { CyclesService } from '../cycles/cycles.service';
import { CardsService } from '../cards/cards.service';
import { TransactionsService as CreditTransactionsService } from '../transactions/transactions.service';
import { CreditOverviewService } from '../overview/credit-overview.service';
import { CreditExportService } from '../export/credit-export.service';
import { CardsController } from '../cards/cards.controller';
import { SummaryService } from '../../summary/summary.service';
import { MovementsService } from '../../movements/movements.service';
import { civilToday } from '../../common/timezone';
import { dateStr } from '../../common/serialize';
import { AdjustmentsService, allocateCredit } from './adjustments.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-4 — conciliación de la deuda real de una tarjeta con su banco,
// contra la BD de DESARROLLO con un usuario desechable `zz_adj_*`:
//  - cargo: sube la deuda en overview, summary y /cycles/current por igual y
//    aparece en el feed (tarjeta y ciclo) como ajuste de solo lectura;
//  - abono: pago sin dinero (primero el ciclo anterior, el resto al actual);
//  - diferencia 0 → 400; vista previa obsoleta → 409; tarjeta archivada → 409;
//  - el viejo POST …/cycles/:cycleId/reconcile (410) se retiró en la Fase 12-1;
//  - el Excel del ciclo lleva los cargos en su total y la hoja "Ajustes";
//  - borrar el usuario sigue en cascada.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_adj_';
const config = { get: () => ({ currency: 'MXN', locale: 'es-MX', timezone: 'America/Mexico_City' }) } as unknown as InstanceConfigService;
const D = (s: string) => new Prisma.Decimal(s);

describe('abono: reparto como pago sin dinero', () => {
  it('primero la deuda anterior, el resto al ciclo actual', () => {
    expect(allocateCredit(D('100'), D('400'))).toEqual({ previous: D('100'), current: D('0') });
    const r = allocateCredit(D('464.87'), D('400'));
    expect([r.previous.toFixed(2), r.current.toFixed(2)]).toEqual(['400.00', '64.87']);
    const z = allocateCredit(D('50'), D('0'));
    expect([z.previous.toFixed(2), z.current.toFixed(2)]).toEqual(['0.00', '50.00']);
  });
});

(RUN ? describe : describe.skip)('conciliación con el banco (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const creditTx = new CreditTransactionsService(prisma);
  const overview = new CreditOverviewService(prisma, cycles);
  const adjustments = new AdjustmentsService(prisma, cycles);
  const summary = new SummaryService(prisma, cycles);
  const movements = new MovementsService(prisma);
  const exporter = new CreditExportService(prisma, config, cycles, overview);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('cargo, abono, validaciones, feed, summary, Excel y cascada', async () => {
    const today = dateStr(civilToday(new Date()));
    const card = await cards.create(userId, { name: 'Tarjeta ajuste', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    // Ciclo anterior con deuda 400 (cerrado a mano, como el scheduler) + ciclo abierto con 300.
    await creditTx.create(userId, { card_id: card.id, transaction_date: today, amount: 400, description: 'compra vieja', is_installment: false, has_cashback: false });
    const first = await prisma.creditCycle.findFirstOrThrow({ where: { cardId: card.id, status: CycleStatus.open } });
    await prisma.creditCycle.update({ where: { id: first.id }, data: { status: CycleStatus.closed, closedAt: new Date(), totalCharged: 400 } });
    const open = await prisma.creditCycle.create({
      data: { userId, cardId: card.id, startDate: civilToday(new Date()), endDate: civilToday(new Date()), paymentDue: civilToday(new Date()), totalCharged: 0, totalPaid: 0, status: CycleStatus.open },
    });
    await creditTx.create(userId, { card_id: card.id, transaction_date: today, amount: 300, description: 'compra nueva', is_installment: false, has_cashback: false });

    const debt = async () => {
      const o = (await overview.overview(userId)).items.find((i) => i.id === card.id)!;
      const cur = await cards.getCurrentCycle(userId, card.id);
      const s = await summary.getSnapshot(userId);
      return { overview: o.deuda_total, current: cur.deuda_total, summary: s.credit.deuda_total_credito, actual: cur.deuda_ciclo_actual, anterior: cur.deuda_ciclo_anterior };
    };
    expect(await debt()).toMatchObject({ overview: '700.00', current: '700.00', summary: '700.00' });

    // Validaciones: vista previa obsoleta → 409; diferencia 0 → 400.
    await expect(adjustments.reconcile(userId, card.id, { bank_balance: 764.87, reason: 'interest', expected_app_balance: 650 })).rejects.toBeInstanceOf(ConflictException);
    await expect(adjustments.reconcile(userId, card.id, { bank_balance: 700, reason: 'other', expected_app_balance: 700 })).rejects.toBeInstanceOf(BadRequestException);

    // CARGO: el banco dice 764.87 → +64.87 al ciclo abierto.
    const charge = await adjustments.reconcile(userId, card.id, { bank_balance: 764.87, reason: 'interest', note: 'prueba', expected_app_balance: 700 });
    expect(charge.adjustment).toMatchObject({ kind: 'charge', amount: '64.87', app_balance: '700.00', applied_current: '64.87', cycle_id: open.id });
    expect(charge.deuda_total).toBe('764.87');
    expect(await debt()).toMatchObject({ overview: '764.87', current: '764.87', summary: '764.87', actual: '364.87', anterior: '400.00' });

    const byCard = (await movements.list(userId, { card_id: card.id, limit: 100 })).items;
    const adj = byCard.find((m) => m.kind === 'adjustment')!;
    expect(adj).toMatchObject({ flow: 'out', amount: '64.87', signed_amount: '-64.87', editable: false, description: 'Ajuste con el banco: intereses · prueba', cycle_id: open.id });
    expect(adj.lock_reason).toMatch(/concilia otra vez/);
    expect((await movements.list(userId, { cycle_id: open.id, limit: 100 })).items.some((m) => m.id === adj.id)).toBe(true);
    expect((await movements.list(userId, { kind: ['adjustment'], limit: 100 })).items.map((m) => m.id)).toContain(adj.id);

    // ABONO: el banco dice 300 → −464.87: 400 al ciclo anterior + 64.87 al actual.
    const credit = await adjustments.reconcile(userId, card.id, { bank_balance: 300, reason: 'bonus', expected_app_balance: 764.87 });
    expect(credit.adjustment).toMatchObject({ kind: 'credit', amount: '464.87', applied_previous: '400.00', applied_current: '64.87', previous_cycle_id: first.id });
    expect(await debt()).toMatchObject({ overview: '300.00', current: '300.00', summary: '300.00', anterior: '0.00', actual: '300.00' });
    const ab = (await movements.list(userId, { cycle_id: first.id, limit: 100 })).items.find((m) => m.kind === 'adjustment')!;
    expect(ab).toMatchObject({ flow: 'in', signed_amount: '464.87' });
    expect((await adjustments.list(userId, card.id)).map((a) => a.kind)).toEqual(['credit', 'charge']);

    // Excel del ciclo abierto: cargos en el total y hoja "Ajustes" (cargo + abono aplicado aquí).
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exporter.cycle(userId, card.id, 'current')).buffer as unknown as ArrayBuffer);
    const res = new Map<string, unknown>();
    wb.getWorksheet('Resumen')!.eachRow((r, n) => n > 1 && res.set(String(r.getCell(1).value), r.getCell(2).value));
    expect(Number(res.get('Ajustes con el banco (cargos)'))).toBe(64.87);
    expect(Number(res.get('Total cargado'))).toBe(364.87);
    expect(wb.getWorksheet('Ajustes')!.rowCount).toBe(1 + 2);

    // Tarjeta archivada → 409.
    await prisma.creditCard.update({ where: { id: card.id }, data: { archivedAt: new Date() } });
    await expect(adjustments.reconcile(userId, card.id, { bank_balance: 1, reason: 'other', expected_app_balance: 300 })).rejects.toBeInstanceOf(ConflictException);
    await prisma.creditCard.update({ where: { id: card.id }, data: { archivedAt: null } });

    // Fase 12-1: el viejo endpoint (410) se retiró del controlador.
    const ctrl = new CardsController(cards, cycles, overview, exporter, adjustments, new IdempotencyService(prisma));
    expect('reconcileCycle' in ctrl).toBe(false);
    expect('closeCycle' in ctrl).toBe(false);

    // Borrar el usuario sigue en cascada (FK NO ACTION a tarjeta y ciclos).
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.creditAdjustment.count({ where: { userId } })).toBe(0);
    userId = '';
  });
});
