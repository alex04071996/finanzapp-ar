import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import type { RejectionCode } from '@finanzapp/contracts';

// Fase 6-1 — red de seguridad de los 4 registros encolables: todo 400/404 sale
// con `code` aunque algún origen no lo ponga (los orígenes conocidos ya lo
// ponen). El resto (401, 403 REAUTH_REQUIRED, 409/422 con código) pasa igual.
const FALLBACK: Record<number, RejectionCode> = { 400: 'VALIDATION_ERROR', 404: 'NOT_FOUND' };

export function withRejectionCode(status: number, response: string | object): object {
  const body: Record<string, unknown> =
    typeof response === 'object' && response !== null
      ? { ...(response as Record<string, unknown>) }
      : { statusCode: status, message: response };
  const fallback = FALLBACK[status];
  if (fallback && body.code === undefined) body.code = fallback;
  return body;
}

@Catch(HttpException)
export class RejectionCodeFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    res.status(status).json(withRejectionCode(status, exception.getResponse()));
  }
}
