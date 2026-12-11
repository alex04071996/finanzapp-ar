import { HttpException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import ExcelJS from 'exceljs';
import { AccountType, PeriodStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PeriodsService } from '../debit/periods/periods.service';
import { AccountsService } from '../debit/accounts/accounts.service';
import { StatsService } from '../stats/stats.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { MovementsService } from '../movements/movements.service';
import { JobsService } from './jobs.service';
import { JobsExportService } from './jobs-export.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-1 — devolución de una venta ya cobrada, contra la BD de DESARROLLO con un usuario
// desechable `zz_refund_*`. Caso del plan: devolución parcial de 300 de una venta de 800 → el
// ingreso del MES DE LA DEVOLUCIÓN baja 300 (el de la venta no cambia) y la venta muestra 500 neto.
// Con factura: resta la parte proporcional y el IVA queda como dato.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_refund_';
const at = (day: string) => new Date(`${day}T18:00:00Z`);
const NOW = at('2026-12-02');

async function rejection(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    return { status: e.getStatus(), code: (e.getResponse() as { code?: string }).code };
  }
  return { status: 0 };
}

(RUN ? describe : describe.skip)('Fase 12-1 — devoluciones (BD de dev)', () => {
  jest.setTimeout(120_000);
  const prisma = new PrismaService();
  const events = new EventEmitter2();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods, events);
  const stats = new StatsService(prisma);
  const config = new InstanceConfigService(prisma, events);
  const movements = new MovementsService(prisma);
  const jobs = new JobsService(prisma, accounts);
  const exporter = new JobsExportService(jobs, config);
  let userId = '';
  let cashId = '';
  let saleId = '';

  const balance = async (id: string) => (await prisma.debitAccount.findUniqueOrThrow({ where: { id } })).currentBalance.toFixed(2);
  const extraIncome = async (month: string) => {
    const m = await stats.month(userId, month);
    const pick = (rows?: { key: unknown; amount: string }[]) => rows?.map((r) => ({ key: r.key, amount: r.amount }));
    return { income: m.totals.income, by_kind: pick(m.extra?.by_kind), by_origin: pick(m.extra?.by_origin) };
  };

  beforeAll(async () => {
    await prisma.$connect();
    await config.onModuleInit();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    cashId = (await accounts.create(userId, { name: 'Efectivo ventas', type: AccountType.cash, initial_balance: 5000 })).id;
    await prisma.debitTransaction.deleteMany({ where: { userId, type: 'deposit' } });
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('devolución parcial de 300 de una venta de 800 → el mes de la devolución −300; la venta muestra 500 neto', async () => {
    const s = await jobs.quickSale(userId, { description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', account_id: cashId, date: '2026-11-12', net_amount: 800 } as never, undefined, NOW);
    saleId = s.id;
    const nov = await extraIncome('2026-11');
    expect(nov.income).toBe('800.00');
    const decBefore = (await stats.month(userId, '2026-12')).totals.income;
    const bal = await balance(cashId);

    const d = await jobs.addRefund(userId, saleId, { account_id: cashId, date: '2026-12-01', amount: 300, note: 'Llegó dañado' }, undefined, NOW);
    expect(d).toMatchObject({ status: 'collected', received: '800.00', refunded: '300.00', refund_state: 'partial', refundable: '500.00', income: '500.00', net_profit: '500.00' });
    expect(d.refunds).toHaveLength(1);
    expect(d.refunds![0]).toMatchObject({ amount: '300.00', income: '300.00', vat_info: '0.00', note: 'Llegó dañado', deletable: true, account: { id: cashId } });
    expect(await balance(cashId)).toBe((Number(bal) - 300).toFixed(2));

    // Estadísticas: noviembre no cambia; diciembre (mes de la devolución) −300, también por tipo y origen.
    expect((await extraIncome('2026-11')).income).toBe('800.00');
    const dec = await extraIncome('2026-12');
    expect(Number(dec.income)).toBeCloseTo(Number(decBefore) - 300, 2);
    expect(dec.by_kind).toEqual([{ key: 'item', amount: '-300.00' }]);
    expect(dec.by_origin).toEqual([{ key: 'Mercado Libre', amount: '-300.00' }]);

    // Feed: "Devolución", resta (no es gasto); no se edita (se corrige desde el trabajo).
    const feed = (await movements.list(userId, { kind: ['refund'] } as never)).items;
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ kind: 'refund', flow: 'out', amount: '300.00', signed_amount: '-300.00', category: null, categorizable: false, editable: false, job: { id: saleId } });
    expect(feed[0]!.description).toBe('Devolución de venta: Audífonos');
    expect(await prisma.debitTransaction.count({ where: { userId, type: 'expense' } })).toBe(0);
  });

  it('rechazos: más que lo que queda, trabajo abierto, fecha en corte cerrado; con devoluciones el cobro no se borra', async () => {
    expect(await rejection(jobs.addRefund(userId, saleId, { account_id: cashId, date: '2026-12-01', amount: 500.01 }, undefined, NOW))).toEqual({ status: 400, code: 'AMOUNT_EXCEEDS_REFUNDABLE' });
    const open = await jobs.create(userId, { description: 'Pendiente', agreed_amount: 100, date: '2026-11-01' } as never, NOW);
    expect(await rejection(jobs.addRefund(userId, open.id, { account_id: cashId, date: '2026-12-01', amount: 10 }, undefined, NOW))).toEqual({ status: 409, code: 'JOB_NOT_COLLECTED' });
    await prisma.monthlyPeriod.create({ data: { userId, periodMonth: 10, periodYear: 2026, startDate: new Date('2026-10-01T00:00:00Z'), endDate: new Date('2026-10-31T00:00:00Z'), status: PeriodStatus.closed, closedAt: NOW } });
    const old = await jobs.quickSale(userId, { description: 'Silla', kind: 'item', account_id: cashId, date: '2026-10-05', net_amount: 200 } as never, undefined, NOW);
    expect(await rejection(jobs.addRefund(userId, old.id, { account_id: cashId, date: '2026-10-20', amount: 50 }, undefined, NOW))).toEqual({ status: 409, code: 'PERIOD_CLOSED' });
    const sale = await jobs.detail(userId, saleId, NOW);
    expect(await rejection(jobs.removePayment(userId, saleId, sale.payments[0]!.id, NOW))).toMatchObject({ status: 409, code: 'JOB_NOT_OPEN' });
  });

  it('devolver lo que queda → "Devuelta" (el estado sigue cobrado); borrar una devolución regresa el dinero', async () => {
    const bal = await balance(cashId);
    const d = await jobs.addRefund(userId, saleId, { account_id: cashId, date: '2026-12-02', amount: 500 }, undefined, NOW);
    expect(d).toMatchObject({ status: 'collected', refunded: '800.00', refund_state: 'full', refundable: '0.00', income: '0.00' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exporter.exportAll(userId, {}, NOW)).buffer as never);
    const sheet = wb.worksheets[0]!;
    const header = (sheet.getRow(1).values as unknown[]).map(String);
    const row = sheet.getRows(2, sheet.rowCount - 1)!.find((r) => String(r.getCell(header.indexOf('Trabajo')).value) === 'Audífonos')!;
    expect(row.getCell(header.indexOf('Estado')).value).toBe('Devuelta');
    expect(Number(row.getCell(header.indexOf('Devuelto')).value)).toBe(800);

    const last = d.refunds![0]!;
    const back = await jobs.removeRefund(userId, saleId, last.id, NOW);
    expect(back).toMatchObject({ refunded: '300.00', refund_state: 'partial', income: '500.00' });
    expect(await balance(cashId)).toBe(bal);
    expect(await prisma.debitTransaction.count({ where: { jobRefundId: last.id } })).toBe(0);
  });

  it('con factura: resta la parte proporcional del ingreso y el IVA es solo un dato', async () => {
    const s = await jobs.quickSale(
      userId,
      { description: 'Laptop', kind: 'item', invoiced: true, account_id: cashId, date: '2026-12-01', net_amount: 1160, breakdown: { subtotal: 1000, vat: 160, isr_withheld: 0, vat_withheld: 0 } } as never,
      undefined,
      NOW,
    );
    expect(s.income).toBe('1000.00');
    const p = await jobs.addRefund(userId, s.id, { account_id: cashId, date: '2026-12-02', amount: 580 }, undefined, NOW);
    expect(p.refunds![0]).toMatchObject({ amount: '580.00', income: '500.00', vat_info: '80.00' });
    const f = await jobs.addRefund(userId, s.id, { account_id: cashId, date: '2026-12-02', amount: 580 }, undefined, NOW);
    expect(f).toMatchObject({ refund_state: 'full', income: '0.00', vat_payable: '160.00' });
    expect(f.refunds!.map((r) => r.income)).toEqual(['500.00', '500.00']);
  });
});
