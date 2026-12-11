import type { ApiErrorCode } from '@finanzapp/contracts';

// Error HTTP del API. `code` solo existe en los errores con código propio
// (contrato: ApiErrorCode); el cliente decide por código, nunca por el texto.
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: ApiErrorCode,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

// El usuario canceló la confirmación de contraseña: la operación NO se hizo.
// El formulario conserva lo escrito (el error solo informa).
export class ReauthCancelledError extends Error {
  constructor() {
    super('Operación cancelada: confirma tu contraseña para guardar los cambios.');
    this.name = 'ReauthCancelledError';
  }
}

// La sesión no se pudo renovar (refresh inválido/caducado): se vuelve al login.
export class SessionExpiredError extends Error {
  constructor() {
    super('Tu sesión expiró. Inicia sesión de nuevo.');
    this.name = 'SessionExpiredError';
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Ocurrió un error inesperado.';
}
