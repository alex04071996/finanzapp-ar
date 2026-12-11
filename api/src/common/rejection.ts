import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { RejectionCode, RejectionError } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-1 — rechazos con código estable (contrato: RejectionCode). El cuerpo
// conserva la forma de siempre de Nest ({ statusCode, message, error }) y suma
// `code`: los clientes actuales siguen leyendo `message`; el móvil offline
// decide por `code` (fix / discard / retry, ver RejectionActionMap).
// ─────────────────────────────────────────────────────────────────────────

const body = (statusCode: number, code: RejectionCode, message: string, error: string): RejectionError => ({
  statusCode,
  code,
  message,
  error,
});

export const validationError = (message: string): HttpException =>
  new BadRequestException(body(400, 'VALIDATION_ERROR', message, 'Bad Request'));

export const notFound = (message: string): HttpException =>
  new NotFoundException(body(404, 'NOT_FOUND', message, 'Not Found'));

export const insufficientFunds = (message: string): HttpException =>
  new BadRequestException(body(400, 'INSUFFICIENT_FUNDS', message, 'Bad Request'));

export const amountExceedsDebt = (message: string): HttpException =>
  new BadRequestException(body(400, 'AMOUNT_EXCEEDS_DEBT', message, 'Bad Request'));

export const cardArchived = (message: string): HttpException =>
  new ConflictException(body(409, 'CARD_ARCHIVED', message, 'Conflict'));

export const accountArchived = (message: string): HttpException =>
  new ConflictException(body(409, 'ACCOUNT_ARCHIVED', message, 'Conflict'));

// Compra → 404 (como antes); pago → 409 (como antes). Mismo código.
export const noOpenCycle = (message: string, status: 404 | 409): HttpException =>
  status === 404
    ? new NotFoundException(body(404, 'NO_OPEN_CYCLE', message, 'Not Found'))
    : new ConflictException(body(409, 'NO_OPEN_CYCLE', message, 'Conflict'));

export const idempotencyMismatch = (): HttpException =>
  new UnprocessableEntityException(
    body(
      422,
      'IDEMPOTENCY_MISMATCH',
      'La clave de idempotencia ya se usó con otra petición',
      'Unprocessable Entity',
    ),
  );

export const idempotencyInProgress = (): HttpException =>
  new ConflictException(
    body(409, 'IDEMPOTENCY_IN_PROGRESS', 'Hay otra petición con la misma clave en curso; reintenta', 'Conflict'),
  );

// Código del cuerpo de un HttpException (si lo trae).
export function codeOf(e: unknown): string | undefined {
  if (!(e instanceof HttpException)) return undefined;
  const r = e.getResponse();
  return r && typeof r === 'object' && 'code' in r ? String((r as { code: unknown }).code) : undefined;
}

// Fase 8a-1 — recurrentes.
export const alreadyConfirmed = (): HttpException =>
  new ConflictException(
    body(409, 'ALREADY_CONFIRMED', 'Esta ocurrencia ya estaba confirmada u omitida; no se registró de nuevo', 'Conflict'),
  );

export const templatePaused = (message = 'La plantilla está pausada o eliminada'): HttpException =>
  new ConflictException(body(409, 'TEMPLATE_PAUSED', message, 'Conflict'));

// Fase 8b-1 — metas: con aportaciones no se borran (se cancelan).
export const planHasContributions = (): HttpException =>
  new ConflictException(body(409, 'PLAN_HAS_CONTRIBUTIONS', 'La meta tiene aportaciones: cancélala en lugar de borrarla', 'Conflict'));

// Fase 11-1 — ingresos extra.
export const jobNotOpen = (message = 'El trabajo ya está cobrado o cancelado'): HttpException =>
  new ConflictException(body(409, 'JOB_NOT_OPEN', message, 'Conflict'));

export const amountExceedsPending = (message: string): HttpException =>
  new BadRequestException(body(400, 'AMOUNT_EXCEEDS_PENDING', message, 'Bad Request'));

export const jobPaymentLocked = (): HttpException =>
  new ConflictException(body(409, 'JOB_PAYMENT_LOCKED', 'Es el cobro de un trabajo: se corrige desde Ingresos extra (bórralo y regístralo otra vez)', 'Conflict'));

export const clientHasJobs = (): HttpException =>
  new ConflictException(body(409, 'CLIENT_HAS_JOBS', 'El cliente tiene trabajos: no se puede borrar', 'Conflict'));

export const jobHasMovements = (): HttpException =>
  new ConflictException(body(409, 'JOB_HAS_MOVEMENTS', 'El trabajo tiene cobros o costos: cancélalo en lugar de borrarlo', 'Conflict'));

// Fase 12-1 — anulaciones y devoluciones.
export const notReversible = (message: string): HttpException =>
  new ConflictException(body(409, 'NOT_REVERSIBLE', message, 'Conflict'));

export const alreadyReversed = (): HttpException =>
  new ConflictException(body(409, 'ALREADY_REVERSED', 'Esta operación ya está anulada', 'Conflict'));

export const periodClosed = (message: string): HttpException =>
  new ConflictException(body(409, 'PERIOD_CLOSED', message, 'Conflict'));

export const jobNotCollected = (): HttpException =>
  new ConflictException(body(409, 'JOB_NOT_COLLECTED', 'Solo se registra una devolución de un trabajo o venta ya cobrado', 'Conflict'));

export const amountExceedsRefundable = (message: string): HttpException =>
  new BadRequestException(body(400, 'AMOUNT_EXCEEDS_REFUNDABLE', message, 'Bad Request'));
