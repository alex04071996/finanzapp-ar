import ExcelJS from 'exceljs';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/timezone';
import { PrismaService } from '../prisma/prisma.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { EXPORT_MAX_ROWS, MovementsService } from './movements.service';
import { MovementsExportService, exportFilename } from './movements-export';
import type { MovementRow } from './movements.mapper';

const D = (s: string) => new Prisma.Decimal(s);

function row(over: Partial<MovementRow> = {}): MovementRow {
  return {
    source: 'debit', id: 'tx-1', operation_id: null, date: dateOnly(2026, 10, 21),
    created_at: new Date('2026-11-21T20:00:00Z'), description: 'Súper Centro', kind: 'expense', flow: 'out',
    amount: D('727.02'), account_id: 'acc-1', account_name: 'Banco Centro', account_archived: false,
    cp_id: null, cp_name: null, category: null, is_installment: null, total_installments: null,
    installments_remaining: null, installment_amount: null, cycle_id: null, legs: null,
    cashback_percentage: null, cashback_amount: null, editable: true, lock_reason: null,
    pay_card_id: null, pay_card_name: null,
    ...over,
  };
}

// Prisma falso: captura cada consulta (Prisma.Sql) y responde en orden.
function fakePrisma(...responses: unknown[][]) {
  const calls: Prisma.Sql[] = [];
  const prisma = {
    $queryRaw: jest.fn((sql: Prisma.Sql | TemplateStringsArray, ...vals: unknown[]) => {
      // $queryRaw(sql) con Prisma.Sql, o como plantilla etiquetada.
      calls.push('values' in sql && 'sql' in sql ? (sql as Prisma.Sql) : Prisma.sql(sql as TemplateStringsArray, ...vals));
      return Promise.resolve(responses.shift() ?? []);
    }),
    debitAccount: { findFirst: jest.fn().mockResolvedValue({ name: 'Banco Centro' }) },
    creditCard: { findFirst: jest.fn().mockResolvedValue({ name: 'Banco Sur' }) },
  };
  return { prisma: prisma as unknown as PrismaService, calls };
}

describe('GET /api/movements/export (Fase 3c-1)', () => {
  it('nombre de archivo con el rango (filtros o, si faltan, las fechas exportadas)', () => {
    const rows = [row({ date: dateOnly(2026, 9, 3) }), row({ date: dateOnly(2026, 10, 20) })];
    expect(exportFilename({ from: '2026-11-01', to: '2026-11-30' }, rows, '2026-11-23')).toBe(
      'movimientos_2026-11-01_a_2026-11-30.xlsx',
    );
    expect(exportFilename({}, rows, '2026-11-23')).toBe('movimientos_2026-10-03_a_2026-11-20.xlsx');
    expect(exportFilename({ from: '2026-01-01' }, [], '2026-11-23')).toBe('movimientos_2026-01-01_a_2026-11-23.xlsx');
  });

  it('usa el MISMO SQL que el feed con todos los filtros y pide MAX+1 filas, sin cursor', async () => {
    const { prisma, calls } = fakePrisma([row()]);
    const svc = new MovementsService(prisma);
    await svc.exportRows('user-1', {
      from: '2026-11-01', to: '2026-11-30', source: 'debit', account_id: 'acc-9',
      kind: ['expense', 'income'], category: ['SUPERMERCADO'], q: '50%_x', sort: 'amount_desc',
    });
    const sql = calls[0]!;
    expect(sql.values).toEqual(
      expect.arrayContaining(['user-1', '2026-11-01', '2026-11-30', 'debit', 'acc-9', 'expense', 'income', 'SUPERMERCADO', '%50\\%\\_x%', EXPORT_MAX_ROWS + 1]),
    );
    expect(sql.sql).toContain('ORDER BY m.amount DESC');
    expect(sql.sql).not.toMatch(/\(m\.date, m\.created_at, m\.id\) [<>]/); // sin keyset
  });

  it('feed y exportación comparten el SQL (mismos filtros → misma consulta salvo LIMIT/cursor)', async () => {
    const a = fakePrisma([]);
    const b = fakePrisma([]);
    const f = { from: '2026-11-01', kind: ['transfer' as const], q: 'renta' };
    await new MovementsService(a.prisma).list('u', { ...f, limit: 10 });
    await new MovementsService(b.prisma).exportRows('u', f);
    expect(a.calls[0]!.sql).toBe(b.calls[0]!.sql);
    expect(a.calls[0]!.values.slice(0, -1)).toEqual(b.calls[0]!.values.slice(0, -1));
  });

  it('más de 10 000 filas → 422 EXPORT_TOO_LARGE con el conteo real', async () => {
    const many = Array.from({ length: EXPORT_MAX_ROWS + 1 }, (_, i) => row({ id: `t${i}` }));
    const { prisma } = fakePrisma(many, [{ count: 12345n }]);
    const err = await new MovementsService(prisma).exportRows('u', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getResponse()).toEqual({
      statusCode: 422,
      code: 'EXPORT_TOO_LARGE',
      count: 12345,
      max: 10000,
      message: expect.stringContaining('12,345 movimientos; el máximo exportable es 10,000'),
    });
  });

  it('libro: una fila por movimiento (como el feed), totales, hoja Partes y hoja Filtros', async () => {
    const rows = [
      row({ id: 'a', kind: 'expense', amount: D('100.00'), description: '=SUMA()', category: 'SUPERMERCADO', source: 'credit', account_name: 'Banco Sur', account_archived: true, cashback_percentage: D('1.50'), cashback_amount: D('1.50') }),
      row({
        id: 'b', kind: 'income', flow: 'in', amount: D('300.00'), description: 'Depósito con tope', operation_id: 'op-1',
        legs: [
          { account_id: 'p', account_name: 'Inversión', flow: 'in', amount: '100.00' },
          { account_id: 's', account_name: 'Inversión — Excedente', flow: 'in', amount: '200.00' },
        ],
      }),
      row({ id: 'c', kind: 'transfer', amount: D('50.00'), description: 'Transferencia a Banco Centro', cp_id: 'x', cp_name: 'Banco Centro' }),
      row({ id: 'd', kind: 'expense', amount: D('20.00'), is_installment: true, total_installments: 6, installments_remaining: 4, installment_amount: D('3.33') }),
    ];
    const movements = { exportRows: jest.fn().mockResolvedValue(rows) } as unknown as MovementsService;
    const config = { get: () => ({ currency: 'MXN', locale: 'es-MX', timezone: 'America/Mexico_City' }) } as unknown as InstanceConfigService;
    const { prisma } = fakePrisma();
    const out = await new MovementsExportService(movements, prisma, config).export('u', {
      from: '2026-11-01', to: '2026-11-30', card_id: 'k1', kind: ['expense'],
    });
    expect(out.filename).toBe('movimientos_2026-11-01_a_2026-11-30.xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out.buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Movimientos', 'Partes', 'Filtros']);

    const ws = wb.getWorksheet('Movimientos')!;
    expect(ws.rowCount).toBe(1 + rows.length + 1); // encabezado + filas + total
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    const col = (h: string) => header.indexOf(h) + 1;
    expect(ws.getRow(2).getCell(col('Descripción')).value).toBe("'=SUMA()");
    expect(ws.getRow(2).getCell(col('Cuenta / tarjeta')).value).toBe('Banco Sur (archivada)');
    expect(ws.getRow(2).getCell(col('Categoría')).value).toBe('Supermercado');
    expect(ws.getRow(2).getCell(col('Monto con signo')).value).toBe(-100);
    expect(ws.getRow(3).getCell(col('Monto')).value).toBe(300); // operación: UNA fila con el total
    expect(ws.getRow(3).getCell(col('Partes')).value).toBe('Inversión +100.00 · Inversión — Excedente +200.00');
    expect(ws.getRow(4).getCell(col('Monto con signo')).value).toBeNull(); // traspaso sin signo
    expect(ws.getRow(4).getCell(col('Contraparte')).value).toBe('Banco Centro');
    expect(ws.getRow(5).getCell(col('Meses')).value).toBe('3 de 6');
    expect(ws.getRow(6).getCell(col('Monto con signo')).value).toMatchObject({ result: 180 }); // −100 + 300 − 20

    const parts = wb.getWorksheet('Partes')!;
    expect(parts.rowCount).toBe(1 + 2);
    expect(parts.getRow(3).getCell(5).value).toBe(200);

    const filters = wb.getWorksheet('Filtros')!;
    const kv = Object.fromEntries(
      Array.from({ length: filters.rowCount - 1 }, (_, i) => [filters.getRow(i + 2).getCell(1).value, filters.getRow(i + 2).getCell(2).value]),
    );
    expect(kv).toMatchObject({ Desde: '2026-11-01', Hasta: '2026-11-30', Tarjeta: 'Banco Sur', Tipo: 'Gasto', Movimientos: '4' });
  });
});
