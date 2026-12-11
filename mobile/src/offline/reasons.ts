import type { PendingType } from './types';

// Fase 6-3 — motivo de un "por revisar" en lenguaje claro, según su code
// (contrato: RejectionCode + motivos locales). `suggest` ordena las acciones de
// la pantalla (RejectionActionMap: fix → corregir; discard → descartar).
export interface Reason {
  title: string;
  detail: string;
  suggest: 'fix' | 'discard' | 'retry';
}

export function reasonFor(code: string | null, serverMessage: string | null): Reason {
  const msg = serverMessage ? ` (${serverMessage})` : '';
  switch (code) {
    case 'VALIDATION_ERROR':
      return { title: 'Datos inválidos', detail: `El servidor no aceptó algún dato${msg}. Corrígelo y reenvíalo.`, suggest: 'fix' };
    case 'NOT_FOUND':
      return { title: 'Tarjeta o cuenta inexistente', detail: 'La tarjeta o cuenta ya no existe. Corrígelo eligiendo otra, o descártalo.', suggest: 'fix' };
    case 'CARD_ARCHIVED':
      return { title: 'Tarjeta archivada', detail: 'La tarjeta está archivada. Restáurala en línea o elige otra.', suggest: 'fix' };
    case 'ACCOUNT_ARCHIVED':
      return { title: 'Cuenta archivada', detail: 'La cuenta está archivada. Restáurala en línea o elige otra.', suggest: 'fix' };
    case 'INSUFFICIENT_FUNDS':
      return { title: 'Saldo insuficiente', detail: 'La cuenta no tenía saldo suficiente al enviarlo. Corrige el monto o la cuenta.', suggest: 'fix' };
    case 'AMOUNT_EXCEEDS_DEBT':
      return { title: 'El pago supera la deuda', detail: `El monto es mayor que la deuda total de la tarjeta${msg}. Corrige el monto.`, suggest: 'fix' };
    case 'NO_OPEN_CYCLE':
      return { title: 'Tarjeta sin ciclo abierto', detail: 'La tarjeta no tenía un ciclo abierto. Reintenta más tarde o descártalo.', suggest: 'discard' };
    case 'IDEMPOTENCY_MISMATCH':
      return { title: 'Conflicto de envío', detail: 'El servidor ya tenía un registro con esta clave. Confirma que no esté ya registrado; reintentar usa una clave nueva.', suggest: 'discard' };
    case 'ALREADY_CONFIRMED':
      return {
        title: 'Ya estaba confirmada',
        detail: 'Esta fecha ya se había confirmado u omitido (quizá desde la web): no se registró de nuevo. Descártalo.',
        suggest: 'discard',
      };
    case 'JOB_NOT_OPEN': // Fase 11-1
      return { title: 'Trabajo ya cobrado o cancelado', detail: 'El trabajo ya no tiene pendiente (quizá se registró desde la web): no se registró de nuevo. Descártalo.', suggest: 'discard' };
    case 'AMOUNT_EXCEEDS_PENDING':
      return { title: 'El cobro supera lo pendiente', detail: `El cobro cubre más de lo que falta del trabajo${msg}. Corrige el monto.`, suggest: 'fix' };
    case 'TEMPLATE_PAUSED':
      return { title: 'Plantilla pausada', detail: 'La plantilla está pausada o se eliminó. Descártalo o reanúdala desde la web.', suggest: 'discard' };
    case 'STALE_PENDING':
      return {
        title: 'Más de 25 días sin enviarse',
        detail: 'Confirma que no esté ya registrado (revisa tus movimientos en línea) antes de reenviarlo; si ya está, descártalo.',
        suggest: 'retry',
      };
    default:
      return { title: 'Rechazado por el servidor', detail: `No se pudo registrar${msg}. Corrígelo, reintenta o descártalo.`, suggest: 'fix' };
  }
}

export const TYPE_LABEL: Record<PendingType, string> = {
  credit_purchase: 'Compra con tarjeta',
  card_payment: 'Pago de tarjeta',
  debit_expense: 'Gasto',
  debit_deposit: 'Depósito',
  transfer: 'Traspaso',
  recurring_confirm: 'Recurrente confirmado', // Fase 8a-1
  recurring_skip: 'Recurrente omitido',
  dividend_confirm: 'Dividendo confirmado', // Fase 10b-1
  dividend_skip: 'Dividendo omitido',
  job_payment: 'Cobro de trabajo', // Fase 11-1
  job_quick_sale: 'Venta', // Fase 11-2: servicio o artículo
  legacy: 'Registro',
};
