import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { withRejectionCode } from './rejection-code.filter';

// L-2 (Fase 13-2) — red de seguridad GLOBAL para errores de Prisma que ningún servicio
// atrapó a propósito (los que YA convierten un P2002 esperado en su propio 409/422 — carreras
// conocidas, ver auth.service.ts/periods.service.ts/etc. — nunca llegan aquí: ya lanzaron su
// propia HttpException antes). Solo entran los que NADIE anticipó. Mapeo por código:
//   P2002 (único duplicado), P2003 (llave foránea) → 409
//   P2025 (registro no encontrado para la operación)                 → 404
//   P2020 (valor fuera de rango de la columna — desbordamiento numérico) → 400
//   cualquier otro código                                            → 500 genérico, SIN
//     detalles al cliente (igual que el 500 por omisión de Nest); el código y el mensaje
//     completos de Prisma quedan en el log del servidor. No se disfraza de 400.
const logger = new Logger('PrismaExceptionFilter');

const STATUS: Record<string, { status: number; message: string }> = {
  P2002: { status: 409, message: 'Ya existe un registro con ese valor único' },
  P2003: { status: 409, message: 'La operación viola una relación con otro registro' },
  P2025: { status: 404, message: 'Registro no encontrado' },
  P2020: { status: 400, message: 'Un valor está fuera del rango permitido' },
};

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const mapped = STATUS[exception.code];
    if (!mapped) {
      // No disfrazado de 400: 500 genérico igual que el de Nest por omisión, sin el mensaje
      // de Prisma (puede traer nombres de tabla/columna). El detalle completo va al log.
      logger.error(`Prisma ${exception.code} sin mapear: ${exception.message}`);
      res.status(500).json({ statusCode: 500, message: 'Internal server error' });
      return;
    }
    res.status(mapped.status).json(withRejectionCode(mapped.status, { statusCode: mapped.status, message: mapped.message }));
  }
}
