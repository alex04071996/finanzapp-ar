import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type {
  ExportTooLargeError,
  MovementSort,
  MovementsExportMaxRows,
  MovementsResponse,
} from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { MovementsExportQueryDto, MovementsQueryDto } from './dto/movements-query.dto';
import { feedSql } from './feed-sql';
import { decodeCursor, encodeCursor, toMovementDto, type MovementRow } from './movements.mapper';

const DEFAULT_LIMIT = 25;
// Fase 3c-1: tope de filas de la exportación (contrato: MovementsExportMaxRows).
export const EXPORT_MAX_ROWS: MovementsExportMaxRows = 10000;

// Feed unificado (Fase 3b) y su exportación (Fase 3c-1): ambos usan el MISMO SQL
// (feed-sql.ts), así el Excel contiene exactamente las filas del feed.
@Injectable()
export class MovementsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: MovementsQueryDto): Promise<MovementsResponse> {
    const sort: MovementSort = q.sort ?? 'date_desc';
    const limit = q.limit ?? DEFAULT_LIMIT;
    const cursor = q.cursor ? decodeCursor(sort, q.cursor) : undefined;
    const rows = await this.prisma.$queryRaw<MovementRow[]>(feedSql(userId, q, { sort, cursor, limit: limit + 1 }));

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map(toMovementDto),
      next_cursor: hasMore && last ? encodeCursor(sort, last) : null,
    };
  }

  // Todas las filas del filtro (sin paginación). Se piden MAX+1: si llegan más
  // de MAX → 422 EXPORT_TOO_LARGE con el conteo real.
  // Fase 7a-1: también la clasificación masiva "sobre lo filtrado" (`action`).
  async exportRows(userId: string, q: MovementsExportQueryDto, action = 'exportable'): Promise<MovementRow[]> {
    const sort: MovementSort = q.sort ?? 'date_desc';
    const rows = await this.prisma.$queryRaw<MovementRow[]>(
      feedSql(userId, q, { sort, limit: EXPORT_MAX_ROWS + 1 }),
    );
    if (rows.length > EXPORT_MAX_ROWS) {
      const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT count(*)::bigint AS count FROM (${feedSql(userId, q, { sort, limit: 2 ** 31 - 1 })}) x`;
      const body: ExportTooLargeError = {
        statusCode: 422,
        code: 'EXPORT_TOO_LARGE',
        message: `El filtro devuelve ${Number(count).toLocaleString('es-MX')} movimientos; el máximo ${action} es ${EXPORT_MAX_ROWS.toLocaleString('es-MX')}. Acota el rango de fechas o los filtros.`,
        count: Number(count),
        max: EXPORT_MAX_ROWS,
      };
      throw new UnprocessableEntityException(body);
    }
    return rows;
  }
}
