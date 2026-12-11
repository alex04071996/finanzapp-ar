import ExcelJS from 'exceljs';
import { CreditCycle, CreditTransaction, CycleStatus, Prisma } from '@prisma/client';
import type { CreditCardOverview } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { dateOnly } from '../../common/timezone';
import { CyclesService } from '../cycles/cycles.service';
import { CreditOverviewService } from '../overview/credit-overview.service';
import { CreditExportService, installmentsForCycle, slug } from './credit-export.service';

const D = (s: string) => new Prisma.Decimal(s);
const config = { get: () => ({ currency: 'MXN', locale: 'es-MX', timezone: 'America/Mexico_City' }) } as unknown as InstanceConfigService;

function plan(over: Partial<CreditTransaction>): CreditTransaction {
  return {
    id: 'p', userId: 'u', cardId: 'k', cycleId: 'c1', amount: D('600.00'), description: 'Laptop',
    transactionDate: dateOnly(2026, 6, 10), isInstallment: true, totalInstallments: 6, installmentsRemaining: 6,
    installmentAmount: D('100.00'), hasCashback: false, cashbackPercentage: null, cashbackAmount: null,
    category: null, nearCutoffReviewed: false, createdAt: new Date(), ...over,
  } as CreditTransaction;
}
const cyc = (id: string, status: CycleStatus, total = '0.00') =>
  ({ id, status, totalCharged: D(total) }) as Pick<CreditCycle, 'id' | 'status' | 'totalCharged'>;

async function read(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

describe('exportación de crédito (Fase 3c-2)', () => {
  it('slug seguro para el nombre de archivo', () => {
    expect(slug('Banco Sur Platino')).toBe('banco-sur-platino');
    expect(slug('Crédito "Ñu" / 2')).toBe('credito-nu-2');
    expect(slug('***')).toBe('tarjeta');
  });

  describe('cuotas del periodo', () => {
    const ids = ['c1', 'c2', 'c3', 'c4'];
    it('ciclo ABIERTO: exactas, "cuota total − restantes + 1"', () => {
      const r = installmentsForCycle(cyc('c4', CycleStatus.open), ids, [plan({ installmentsRemaining: 3 }), plan({ id: 'q', installmentsRemaining: 0 })], D('0'));
      expect(r.exact).toBe(true);
      expect(r.charges.map((c) => `${c.number} de ${c.total}`)).toEqual(['4 de 6']);
      expect(r.total.toFixed(2)).toBe('100.00');
    });
    it('ciclo CERRADO: se listan si cuadran al centavo con total − compras únicas', () => {
      // Compra en c1 a 6 meses → en c3 se cobró la cuota 3; total al cierre 250 = 150 compras + 100 cuota.
      const r = installmentsForCycle(cyc('c3', CycleStatus.closed, '250.00'), ids, [plan({ installmentsRemaining: 3 })], D('150.00'));
      expect(r.exact).toBe(true);
      expect(r.charges.map((c) => c.number)).toEqual([3]);
    });
    it('ciclo CERRADO que no cuadra → una sola línea con el total al cierre', () => {
      const r = installmentsForCycle(cyc('c3', CycleStatus.closed, '271.86'), ids, [plan({})], D('150.00'));
      expect(r.exact).toBe(false);
      expect(r.total.toFixed(2)).toBe('121.86');
    });
    it('plan terminado o posterior al ciclo: no cobra cuota', () => {
      const r = installmentsForCycle(cyc('c2', CycleStatus.closed, '0.00'), ids, [plan({ cycleId: 'c3' }), plan({ id: 'z', totalInstallments: 1, cycleId: 'c1' })], D('0'));
      expect(r.charges).toEqual([]);
      expect(r.exact).toBe(true);
    });
  });

  it('libro "Tarjetas": una fila por tarjeta (cifras de overview) + totales numéricos', async () => {
    const item = (over: Partial<CreditCardOverview>): CreditCardOverview => ({
      id: 'k', name: 'Banco Sur', cut_off_day: 12, payment_due_day: 2, reminder_days_before: 2, cashback_balance: '10.00',
      archived_at: null, created_at: '2026-01-01T00:00:00.000Z', deuda_a_pagar: '100.00', deuda_ciclo_actual: '50.00', deuda_total: '150.00', cuotas_futuras: '20.00',
      deuda_total_con_cuotas: '170.00', proximo_pago: { date: '2026-12-02', days_until: 9, ciclo: 'anterior' },
      proximo_corte: { date: '2026-12-12', days_until: 19 }, can_archive: false, ...over,
    });
    const overview = {
      overview: jest.fn().mockResolvedValue({ items: [item({}), item({ id: 'x', name: '=Archivada', archived_at: '2026-11-01T00:00:00.000Z', deuda_total_con_cuotas: '0.00', cashback_balance: '0.00', proximo_pago: null, proximo_corte: null })], totals: {} }),
    } as unknown as CreditOverviewService;
    const svc = new CreditExportService({} as PrismaService, config, {} as CyclesService, overview);
    const out = await svc.cards('u', true);
    expect(out.filename).toMatch(/^tarjetas_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const ws = (await read(out.buffer)).getWorksheet('Tarjetas')!;
    const hdr = (ws.getRow(1).values as unknown[]).slice(1);
    const col = (h: string) => hdr.indexOf(h) + 1;
    expect(ws.getRow(2).getCell(col('Próximo corte')).value).toEqual(new Date(Date.UTC(2026, 11, 12)));
    expect(ws.getRow(2).getCell(col('Deuda total con cuotas')).value).toBe(170);
    expect(ws.getRow(3).getCell(col('Tarjeta')).value).toBe("'=Archivada"); // sanitizado
    expect(ws.getRow(3).getCell(col('Estado')).value).toBe('Archivada');
    expect(ws.getRow(4).getCell(col('Deuda total con cuotas')).value).toMatchObject({ result: 170 });
  });

  it('estado de ciclo: Resumen cuadra (compras + cuotas = total), Compras, Cuotas y Pagos (partes PF1 unidas)', async () => {
    const cycle = { id: 'c2', cardId: 'k', status: CycleStatus.closed, totalCharged: D('350.00'), totalPaid: D('300.00'),
      startDate: dateOnly(2026, 9, 13), endDate: dateOnly(2026, 10, 12), paymentDue: dateOnly(2026, 11, 2) };
    const purchases = [
      plan({ id: 'a', isInstallment: false, totalInstallments: null, installmentsRemaining: null, installmentAmount: null, amount: D('250.00'), description: 'Súper', cycleId: 'c2', hasCashback: true, cashbackPercentage: D('1.00'), cashbackAmount: D('2.50') }),
    ];
    const prisma = {
      creditAdjustment: { findMany: jest.fn().mockResolvedValue([]) }, // Fase 3c-4: sin ajustes
      creditCard: { findFirst: jest.fn().mockResolvedValue({ id: 'k', name: 'Banco Sur', cutOffDay: 12, paymentDueDay: 2, archivedAt: null, cashbackBalance: D('0') }) },
      creditCycle: {
        findFirst: jest.fn().mockResolvedValue(cycle),
        findMany: jest.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]),
      },
      creditTransaction: {
        findMany: jest.fn(({ where }: { where: { cycleId?: string } }) =>
          Promise.resolve(where.cycleId ? purchases : [plan({ cycleId: 'c1', installmentsRemaining: 4 })]),
        ),
      },
      debitTransaction: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'r1', operationId: 'op', transactionDate: dateOnly(2026, 10, 1), amount: D('120.00'), account: { name: 'MP — Excedente', parent: { name: 'Banco Norte' } } },
          { id: 'r2', operationId: 'op', transactionDate: dateOnly(2026, 10, 1), amount: D('180.00'), account: { name: 'Banco Norte', parent: null } },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
    } as unknown as PrismaService;
    const svc = new CreditExportService(prisma, config, {} as CyclesService, {} as CreditOverviewService);
    const out = await svc.cycle('u', 'k', 'c2');
    expect(out.filename).toBe('estado_banco-sur_2026-10-13_a_2026-11-12.xlsx');
    const wb = await read(out.buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Resumen', 'Compras', 'Cuotas del periodo', 'Ajustes', 'Pagos']);
    const res = wb.getWorksheet('Resumen')!;
    const val = (k: string) => {
      for (let i = 2; i <= res.rowCount; i++) if (res.getRow(i).getCell(1).value === k) return res.getRow(i).getCell(2).value ?? res.getRow(i).getCell(3).value;
      return undefined;
    };
    expect(val('Compras del ciclo (sin meses)')).toBe(250);
    expect(val('Cuotas de planes a meses del periodo')).toBe(100);
    expect(val('Total cargado')).toBe(350);
    expect(val('Saldo del ciclo')).toBe(50);
    expect(val('Pagos registrados en el periodo')).toBe(300);
    expect(String(val('Nota'))).toMatch(/1 pago\(s\).*sin enlace/);
    const cuotas = wb.getWorksheet('Cuotas del periodo')!;
    expect(cuotas.getRow(2).getCell(4).value).toBe('2 de 6');
    const pagos = wb.getWorksheet('Pagos')!;
    expect(pagos.rowCount).toBe(1 + 1 + 1); // encabezado + 1 pago (2 partes unidas) + total
    expect(pagos.getRow(2).getCell(2).value).toBe('Banco Norte');
    expect(pagos.getRow(2).getCell(3).value).toBe(300);
  });
});
