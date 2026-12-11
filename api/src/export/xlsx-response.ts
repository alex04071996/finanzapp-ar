import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Respuesta de archivo Excel. El nombre solo lleva [a-z0-9_.-] (slug + fechas
// YYYY-MM-DD), así que no requiere escape en Content-Disposition.
export function xlsxResponse(res: Response, file: { filename: string; buffer: Buffer }): StreamableFile {
  res.set({
    'Content-Type': XLSX_MIME,
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'no-store',
  });
  return new StreamableFile(file.buffer);
}

// "Banco Sur Platino" → "banco-sur-platino" (nombre de archivo seguro).
export function slug(name: string, fallback = 'archivo'): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || fallback
  );
}
