// Tipos genéricos compartidos por todos los módulos.
// Convenciones del contrato (todo el proyecto):
//   - Dinero en RESPUESTAS: string con 2 decimales ("1234.56"); null si aplica.
//   - Dinero en REQUESTS (formato de cable): number (el backend valida con
//     @IsNumber({ maxDecimalPlaces: 2 })). El formulario del cliente conserva su
//     estado como string y convierte a number al enviar.
//   - Fechas date-only: string "YYYY-MM-DD".
//   - Timestamps: string ISO 8601 (el backend los emite con .toISOString()).

export interface ApiError {
  message: string | string[];
  error: string;
  statusCode: number;
}

// Errores con código propio (Fase 3a). El cliente decide por `code`, no por el
// texto: REAUTH_REQUIRED (403) abre el modal de confirmación de contraseña;
// INVALID_PASSWORD (401 de POST /auth/reauth) NO debe disparar la renovación
// del access token. EXPORT_TOO_LARGE (422, Fase 3c-1): la exportación supera el
// tope de filas (ExportTooLargeError).
// Fase 6-1: más los códigos de rechazo de los registros (RejectionCode).
export type ApiErrorCode = 'REAUTH_REQUIRED' | 'INVALID_PASSWORD' | 'EXPORT_TOO_LARGE' | RejectionCode;

export interface CodedApiError {
  statusCode: number;
  code: ApiErrorCode;
  message: string;
}

// ─────────────── Rechazos estables de los registros (Fase 6-1) ───────────────
// Aplican a los 4 registros que el móvil puede encolar sin conexión:
//   POST /api/credit/transactions          (compra con tarjeta)
//   POST /api/credit/cards/:cardId/payment (pago de tarjeta)
//   POST /api/debit/transactions           (gasto / depósito)
//   POST /api/debit/accounts/transfer      (traspaso)
// Todo 4xx de esas rutas trae `code`. `message` conserva el texto de siempre
// (string; lista de strings en VALIDATION_ERROR, que además aplica a TODA ruta
// con DTO). El cliente decide por `code`, nunca por el texto.
export type RejectionCode =
  | 'VALIDATION_ERROR' //        400  datos inválidos (DTO, fecha, monto ≤ 0, misma cuenta origen/destino, clave no UUID)
  | 'NOT_FOUND' //               404  tarjeta / cuenta (origen o destino) inexistente o ajena
  | 'CARD_ARCHIVED' //           409  tarjeta archivada
  | 'ACCOUNT_ARCHIVED' //        409  cuenta archivada (cualquiera de las dos en un traspaso)
  | 'INSUFFICIENT_FUNDS' //      400  saldo insuficiente (principal + sub-apartado, PF1)
  | 'AMOUNT_EXCEEDS_DEBT' //     400  el pago supera la deuda total de la tarjeta
  | 'NO_OPEN_CYCLE' //           404 (compra) / 409 (pago)  la tarjeta no tiene ciclo abierto
  | 'IDEMPOTENCY_MISMATCH' //    422  misma Idempotency-Key con otro cuerpo/ruta
  | 'IDEMPOTENCY_IN_PROGRESS' // 409  otra petición con la misma clave está en curso
  | 'ALREADY_CONFIRMED' //       409  la ocurrencia recurrente ya estaba confirmada u omitida (Fase 8a-1)
  | 'TEMPLATE_PAUSED' //          409  la plantilla recurrente está pausada o archivada (Fase 8a-1)
  | 'PLAN_HAS_CONTRIBUTIONS' // 409  una meta con aportaciones no se borra: se cancela (Fase 8b-1)
  | 'JOB_NOT_OPEN' //            409  el trabajo ya está cobrado o cancelado (Fase 11-1)
  | 'AMOUNT_EXCEEDS_PENDING' //  400  el cobro cubre más que lo pendiente del trabajo (Fase 11-1)
  | 'JOB_PAYMENT_LOCKED' //      409  el cobro de un trabajo se corrige desde el trabajo (Fase 11-1)
  | 'CLIENT_HAS_JOBS' //         409  un cliente con trabajos no se borra (Fase 11-1)
  | 'JOB_HAS_MOVEMENTS' //       409  un trabajo con cobros o costos no se borra: se cancela (Fase 11-1)
  | 'NOT_REVERSIBLE' //          409  el movimiento no se puede anular (motivo en el mensaje) (Fase 12-1)
  | 'ALREADY_REVERSED' //        409  la operación ya está anulada (Fase 12-1)
  | 'PERIOD_CLOSED' //           409  la fecha cae en un corte mensual cerrado (Fase 12-1)
  | 'JOB_NOT_COLLECTED' //       409  solo se devuelve un trabajo o venta cobrado (Fase 12-1)
  | 'AMOUNT_EXCEEDS_REFUNDABLE' // 400  la devolución supera lo recibido menos lo devuelto (Fase 12-1)
  | 'SETUP_TOKEN_INVALID' //     403  falta o no coincide el token de instalación (Fase 13-1)
  | 'SETUP_CLOSED'; //           409  la instancia ya tiene administrador: la instalación está cerrada (Fase 13-1)

// Qué hace el cliente con cada rechazo (decisión c de la Fase 6):
//   fix     → "Por revisar" con el motivo: el usuario corrige y reenvía, o descarta.
//   discard → "Por revisar" con el motivo: solo se puede descartar.
//   retry   → reintento automático (nunca se muestra). También 5xx y errores de red.
// Nada se descarta solo; el resto de la cola sigue sincronizándose.
export type RejectionAction = 'fix' | 'discard' | 'retry';
export interface RejectionActionMap {
  VALIDATION_ERROR: 'fix';
  NOT_FOUND: 'fix'; // elegir otra tarjeta/cuenta
  CARD_ARCHIVED: 'fix'; // elegir otra o restaurarla (en línea)
  ACCOUNT_ARCHIVED: 'fix';
  INSUFFICIENT_FUNDS: 'fix';
  AMOUNT_EXCEEDS_DEBT: 'fix';
  NO_OPEN_CYCLE: 'discard';
  IDEMPOTENCY_MISMATCH: 'discard';
  IDEMPOTENCY_IN_PROGRESS: 'retry';
  ALREADY_CONFIRMED: 'discard'; // ya registrada: descartar el pendiente
  TEMPLATE_PAUSED: 'discard';
  PLAN_HAS_CONTRIBUTIONS: 'discard'; // no aplica a registros encolables
  JOB_NOT_OPEN: 'discard'; // ya cobrado o cancelado (quizá desde la web)
  AMOUNT_EXCEEDS_PENDING: 'fix';
  JOB_PAYMENT_LOCKED: 'discard'; // no aplica a registros encolables
  CLIENT_HAS_JOBS: 'discard'; // no aplica a registros encolables
  JOB_HAS_MOVEMENTS: 'discard'; // no aplica a registros encolables
  NOT_REVERSIBLE: 'discard'; // Fase 12-1: anulaciones y devoluciones solo en la web (no se encolan)
  ALREADY_REVERSED: 'discard';
  PERIOD_CLOSED: 'discard';
  JOB_NOT_COLLECTED: 'discard';
  AMOUNT_EXCEEDS_REFUNDABLE: 'fix';
  SETUP_TOKEN_INVALID: 'discard'; // Fase 13-1 (solo la web de instalación; nunca en la cola)
  SETUP_CLOSED: 'discard';
}

export interface RejectionError {
  statusCode: number;
  code: RejectionCode;
  message: string | string[];
  error: string;
}

// Idempotencia (Fase 6-1). Cabecera opcional `Idempotency-Key: <UUID>` en los 4
// registros. Sin ella, el comportamiento no cambia. Con ella:
//  - misma clave + mismo cuerpo y ruta → misma respuesta (código y cuerpo) sin
//    repetir la operación, con la cabecera `Idempotent-Replayed: true`;
//  - misma clave + cuerpo o ruta distintos → 422 IDEMPOTENCY_MISMATCH;
//  - misma clave con otra petición en curso → 409 IDEMPOTENCY_IN_PROGRESS
//    (cabecera Retry-After: 1);
//  - solo se guardan respuestas 2xx: tras un rechazo la clave sigue libre
//    (corregir y reenviar con la misma clave funciona);
//  - retención 30 días: pasado ese plazo la clave se olvida.
export type IdempotencyKeyHeader = 'Idempotency-Key';
export type IdempotencyRetentionDays = 30;

export interface PaginatedResponse<T> {
  total: number;
  limit: number;
  offset: number;
  items: T[];
}
