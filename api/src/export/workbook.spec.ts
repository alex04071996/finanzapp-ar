import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { buildWorkbook, civilDate, currencyNumFmt, defineSheet, sanitizeText, toCell } from './workbook';

interface Row {
  date: string;
  text: string;
  money: string | null;
  qty: number;
  pct: Prisma.Decimal | null;
}

async function readBack(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

describe('exportación a Excel — helper genérico (Fase 3c-1)', () => {
  it('sanitiza el texto contra inyección de fórmulas (= + - @ tab CR)', () => {
    for (const bad of ['=HYPERLINK("x")', '+1', '-2+3', '@SUM(A1)', '\tx', '\rx']) {
      expect(sanitizeText(bad)).toBe(`'${bad}`);
    }
    for (const ok of ['Súper Centro', '1 + 1', 'Pago -', '', 'a=b']) expect(sanitizeText(ok)).toBe(ok);
  });

  it('convierte cada tipo de columna a su tipo de celda real', () => {
    expect(toCell('money', '1234.5')).toBe(1234.5);
    expect(toCell('money', new Prisma.Decimal('-0.105'))).toBe(-0.11);
    expect(toCell('integer', 3.9)).toBe(3);
    expect(toCell('percent', '1.50')).toBeCloseTo(0.015);
    expect(toCell('date', '2026-11-21')).toEqual(new Date(Date.UTC(2026, 10, 21)));
    expect(toCell('text', '=1+1')).toBe("'=1+1");
    expect(toCell('money', null)).toBeNull();
    expect(toCell('text', '')).toBeNull();
    expect(() => toCell('date', '21/11/2026')).toThrow();
    expect(civilDate(new Date('2026-11-21T23:59:00Z'))).toEqual(new Date(Date.UTC(2026, 10, 21)));
  });

  it('formato de moneda con el símbolo de la instancia', () => {
    expect(currencyNumFmt('MXN', 'es-MX')).toBe('"$"#,##0.00;-"$"#,##0.00');
    expect(currencyNumFmt('EUR', 'es-ES')).toBe('"€"#,##0.00;-"€"#,##0.00');
  });

  it('el libro conserva números, fechas, texto sanitizado, formatos y la fila de totales', async () => {
    const rows: Row[] = [
      { date: '2026-11-01', text: 'Súper Centro', money: '-727.02', qty: 1, pct: new Prisma.Decimal('1.00') },
      { date: '2026-11-15', text: '=cmd|"/c calc"!A1', money: '1000.00', qty: 2, pct: null },
      { date: '2026-11-20', text: 'Traspaso', money: null, qty: 3, pct: null },
    ];
    const sheet = defineSheet<Row>({
      name: 'Prueba',
      rows,
      columns: [
        { header: 'Fecha', type: 'date', value: (r) => r.date },
        { header: 'Texto', type: 'text', value: (r) => r.text },
        { header: 'Monto', type: 'money', value: (r) => r.money },
        { header: 'Cantidad', type: 'integer', value: (r) => r.qty },
        { header: 'Cashback', type: 'percent', value: (r) => r.pct },
      ],
      totals: { label: 'Total', columns: ['Monto', 'Cantidad'] },
    });
    const wb = await readBack(await buildWorkbook([sheet], { currency: 'MXN', locale: 'es-MX' }));
    const ws = wb.getWorksheet('Prueba')!;

    expect(ws.getRow(1).values).toEqual([undefined, 'Fecha', 'Texto', 'Monto', 'Cantidad', 'Cashback']);
    expect(ws.getCell('A2').value).toEqual(new Date(Date.UTC(2026, 10, 1)));
    expect(ws.getCell('A2').numFmt).toBe('dd/mm/yyyy');
    expect(ws.getCell('B3').value).toBe(`'=cmd|"/c calc"!A1`); // texto, nunca fórmula
    expect(ws.getCell('C2').value).toBe(-727.02);
    expect(typeof ws.getCell('C3').value).toBe('number');
    expect(ws.getCell('C2').numFmt).toBe('"$"#,##0.00;-"$"#,##0.00');
    expect(ws.getCell('C4').value).toBeNull(); // vacío, no 0
    expect(ws.getCell('E2').value).toBeCloseTo(0.01);
    expect(ws.getCell('E2').numFmt).toBe('0.00%');
    // Totales: fórmula SUM con su resultado ya calculado.
    expect(ws.getCell('A5').value).toBe('Total');
    expect(ws.getCell('C5').value).toEqual({ formula: 'SUM(C2:C4)', result: 272.98 });
    expect(ws.getCell('D5').value).toEqual({ formula: 'SUM(D2:D4)', result: 6 });
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  });

  it('rechaza totales sobre columnas que no son numéricas', () => {
    expect(() =>
      defineSheet<Row>({
        name: 'X',
        rows: [],
        columns: [{ header: 'Texto', type: 'text', value: (r) => r.text }],
        totals: { label: 'Total', columns: ['Texto'] },
      }),
    ).toThrow('Columna de total inválida');
  });

  it('U-1b: exceljs genera el GUID de la regla x14 con el uuid parcheado (override 11.1.1)', async () => {
    // exceljs solo llama a uuid.v4 al escribir formato condicional "ext" (dataBar sin
    // gradiente, iconSet especial). Se prueba esa ruta de punta a punta.
    const fromExcel = require.resolve('uuid/package.json', { paths: [require.resolve('exceljs')] });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { version } = require(fromExcel) as { version: string };
    expect(version.split('.').map(Number)).toEqual([11, 1, 1]);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Datos');
    ws.addRows([[1], [5], [9]]);
    ws.addConditionalFormatting({
      ref: 'A1:A3',
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          gradient: false,
          cfvo: [{ type: 'min' }, { type: 'max' }],
          color: { argb: 'FF638EC6' },
        } as unknown as ExcelJS.ConditionalFormattingRule,
      ],
    });
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const JSZip = (await import('jszip')).default;
    const xml = await (await JSZip.loadAsync(buf)).file('xl/worksheets/sheet1.xml')!.async('string');
    const ids = xml.match(/\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\}/g) ?? [];
    expect(ids.length).toBeGreaterThanOrEqual(1); // GUID v4 de la regla x14 (generado por uuid)
    const back = await readBack(buf);
    expect(back.getWorksheet('Datos')!.getCell('A3').value).toBe(9);
  });
});
