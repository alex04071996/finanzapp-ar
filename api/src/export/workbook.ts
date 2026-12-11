import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Exportación a Excel (Fase 3c-1) — helper GENÉRICO y reutilizable.
// Cada columna declara su tipo y la celda se escribe con el tipo real:
//   money   → número con formato de moneda de la instancia (nunca texto)
//   date    → fecha de Excel (desde 'YYYY-MM-DD', medianoche UTC = fecha civil)
//   integer → número entero
//   percent → número (0–100 en el dato) mostrado como porcentaje
//   text    → texto SANITIZADO contra inyección de fórmulas (CSV/formula
//             injection): si empieza con = + - @ tab o CR se antepone '.
// Solo GENERA archivos; nunca lee archivos del usuario.
// ─────────────────────────────────────────────────────────────────────────

export type ColumnType = 'text' | 'money' | 'date' | 'integer' | 'percent' | 'decimal'; // Fase 10b: decimal = títulos/precios (hasta 6)
type Raw = string | number | Prisma.Decimal | Date | null | undefined;

export interface ColumnSpec<R> {
  header: string;
  type: ColumnType;
  width?: number;
  value: (row: R) => Raw;
}

export interface SheetSpec<R> {
  name: string;
  columns: ColumnSpec<R>[];
  rows: readonly R[];
  // Fila de totales al final: etiqueta en la primera columna y SUM (fórmula con
  // su resultado ya calculado) en las columnas indicadas (deben ser money/integer).
  totals?: { label: string; columns: string[] };
}

// Hoja ya resuelta (celdas tipadas): permite mezclar hojas de filas distintas.
export interface BuiltSheet {
  name: string;
  columns: { header: string; type: ColumnType; width: number }[];
  cells: (ExcelJS.CellValue | null)[][];
  totals?: { label: string; columnIndexes: number[] };
}

export interface WorkbookFormat {
  currency: string; // ISO 4217 (instance_config)
  locale: string; // BCP 47 (instance_config)
}

const FORMULA_START = /^[=+\-@\t\r]/;

export function sanitizeText(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

// 'YYYY-MM-DD' → Date a medianoche UTC (Excel la muestra como esa fecha civil).
export function civilDate(value: string | Date): Date {
  if (value instanceof Date) return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new Error(`Fecha inválida para exportar: ${value}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function toDecimal(value: string | number | Prisma.Decimal): Prisma.Decimal {
  try {
    const d = new Prisma.Decimal(value);
    if (d.isFinite()) return d;
  } catch {
    // cae al error de abajo
  }
  throw new Error(`Número inválido para exportar: ${String(value)}`);
}

const toNumber = (value: string | number | Prisma.Decimal): number => toDecimal(value).toNumber();

export function toCell(type: ColumnType, raw: Raw): ExcelJS.CellValue | null {
  if (raw === null || raw === undefined || raw === '') return null;
  switch (type) {
    case 'text':
      return sanitizeText(raw instanceof Date ? raw.toISOString() : String(raw));
    case 'money':
      // Redondeo decimal exacto a centavos (HALF_UP), sin aritmética de float.
      return toDecimal(raw as string | number | Prisma.Decimal).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber();
    case 'decimal':
      return toDecimal(raw as string | number | Prisma.Decimal).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP).toNumber();
    case 'integer':
      return Math.trunc(toNumber(raw as string | number | Prisma.Decimal));
    case 'percent':
      return toNumber(raw as string | number | Prisma.Decimal) / 100;
    case 'date':
      return civilDate(raw as string | Date);
  }
}

export function defineSheet<R>(spec: SheetSpec<R>): BuiltSheet {
  const columns = spec.columns.map((c) => ({ header: c.header, type: c.type, width: c.width ?? 14 }));
  const cells = spec.rows.map((row) => spec.columns.map((c) => toCell(c.type, c.value(row))));
  let totals: BuiltSheet['totals'];
  if (spec.totals) {
    const columnIndexes = spec.totals.columns.map((h) => {
      const i = spec.columns.findIndex((c) => c.header === h);
      const col = spec.columns[i];
      if (!col || (col.type !== 'money' && col.type !== 'integer')) {
        throw new Error(`Columna de total inválida: ${h}`);
      }
      return i;
    });
    totals = { label: spec.totals.label, columnIndexes };
  }
  return { name: spec.name, columns, cells, totals };
}

// Formato de moneda de Excel con el símbolo de la instancia (p. ej. "$"#,##0.00).
export function currencyNumFmt(currency: string, locale: string): string {
  let symbol = currency;
  try {
    symbol =
      new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(1).find((p) => p.type === 'currency')
        ?.value ?? currency;
  } catch {
    // moneda/locale no soportados → código ISO
  }
  const s = `"${symbol.replace(/"/g, '')}"`;
  return `${s}#,##0.00;-${s}#,##0.00`;
}

const NUM_FMT: Record<Exclude<ColumnType, 'text' | 'money'>, string> = {
  date: 'dd/mm/yyyy',
  integer: '0',
  percent: '0.00%',
  decimal: '#,##0.00####',
};

function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export async function buildWorkbook(sheets: BuiltSheet[], format: WorkbookFormat): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FinanzApp';
  wb.created = new Date();
  const moneyFmt = currencyNumFmt(format.currency, format.locale);

  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = sheet.columns.map((c) => ({
      header: c.header,
      width: c.width,
      style: { numFmt: c.type === 'money' ? moneyFmt : c.type === 'text' ? '@' : NUM_FMT[c.type] },
    }));
    // El encabezado es texto propio (no requiere sanitizar) y en negrita.
    ws.getRow(1).font = { bold: true };
    for (const row of sheet.cells) ws.addRow(row);
    if (sheet.cells.length > 0) {
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } };
    }

    if (sheet.totals) {
      const first = 2;
      const last = sheet.cells.length + 1;
      const values: (ExcelJS.CellValue | null)[] = sheet.columns.map(() => null);
      values[0] = sanitizeText(sheet.totals.label);
      for (const i of sheet.totals.columnIndexes) {
        const result = sheet.cells
          .reduce((acc, r) => (typeof r[i] === 'number' ? acc.plus(r[i] as number) : acc), new Prisma.Decimal(0))
          .toNumber();
        const letter = colLetter(i);
        values[i] = {
          formula: sheet.cells.length ? `SUM(${letter}${first}:${letter}${last})` : '0',
          result,
        };
      }
      const totalRow = ws.addRow(values);
      totalRow.font = { bold: true };
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
