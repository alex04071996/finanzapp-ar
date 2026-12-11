// Fix C1 — registro de errores de los clientes (hoy solo el APK).
// Sin datos financieros ni tokens: el cliente limpia el texto antes de guardarlo
// y el servidor vuelve a recortar.

export type ClientErrorPlatform = 'android' | 'web';
/** Quién lo atrapó: un error boundary de pantalla, el manejador global de JS o la prueba manual. */
export type ClientErrorSource = 'boundary' | 'global' | 'test';

/** Un error tal como lo guarda y envía el cliente. */
export interface ClientErrorInput {
  /** UUID generado en el cliente; reenviar el mismo no duplica. */
  client_id: string;
  /** ISO 8601 del momento del error (reloj del teléfono). */
  occurred_at: string;
  /** ≤ 500 caracteres. */
  message: string;
  /** ≤ 4000 caracteres. */
  stack: string | null;
  /** ≤ 2000 caracteres (pila de componentes de React). */
  component_stack: string | null;
  /** Plantilla de ruta, sin parámetros (p. ej. `(app)/credit/[cardId]`). ≤ 200. */
  screen: string | null;
  /** Versión de la app (p. ej. `1.8.1`). ≤ 20. */
  app_version: string;
  platform: ClientErrorPlatform;
  fatal: boolean;
  source: ClientErrorSource;
}

/** POST /api/client-errors — hasta 10 por envío. */
export interface ClientErrorsRequest {
  errors: ClientErrorInput[];
}

export interface ClientErrorsResponse {
  /** Cuántos se guardaron (los repetidos por `client_id` no cuentan). */
  accepted: number;
}

export interface ClientErrorItem extends ClientErrorInput {
  id: string;
  received_at: string;
}

/** GET /api/client-errors — los más recientes primero. */
export interface ClientErrorListResponse {
  items: ClientErrorItem[];
  retention_days: number;
  max_per_user: number;
}
