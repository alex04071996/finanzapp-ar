import type { ClientErrorInput, ClientErrorSource, ClientErrorsRequest } from '@finanzapp/contracts';
import type { SqlDb } from './types';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — últimos errores de JS de la app en la base local cifrada
// (`client_errors`, esquema v2) y su envío a POST /api/client-errors al
// sincronizar (también los ocurridos sin conexión). Puro sobre SqlDb (probado
// con node:sqlite). SIN datos financieros ni tokens: el texto se limpia ANTES
// de guardarlo y la pantalla es la plantilla de ruta, sin parámetros.
// ─────────────────────────────────────────────────────────────────────────

export const CLIENT_ERRORS_MAX_LOCAL = 50;
export const CLIENT_ERRORS_PER_REQUEST = 10;
/** `name` del error de prueba de Ajustes (se registra con origen 'test'). */
export const TEST_ERROR_NAME = 'ErrorDePrueba';
const MAX = { message: 500, stack: 4000, component_stack: 2000, screen: 200, app_version: 20 } as const;

/** Quita lo que no debe salir del teléfono: tokens, correos, montos, números largos. */
export function scrubText(s: string, opts: { numbers?: boolean } = {}): string {
  let out = s
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]') // JWT
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 [token]')
    .replace(/\b(access_token|refresh_token|token|password|contraseña|answer)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1$2[oculto]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[correo]');
  if (opts.numbers !== false) {
    out = out
      .replace(/[-−]?\$\s?\d[\d,]*(\.\d+)?/g, '[monto]') // $1,234.56
      .replace(/\b\d{1,3}(,\d{3})+(\.\d+)?\b/g, '[monto]') // 12,345.00
      .replace(/\b\d+\.\d{2}\b/g, '[monto]') // 432.10
      .replace(/\b\d{8,}\b/g, '[número]'); // cuentas, tarjetas
  }
  return out;
}

const cut = (s: string | null | undefined, n: number): string | null => (s ? s.slice(0, n) : null);

export interface ErrorContext {
  screen: string | null;
  fatal: boolean;
  source: ClientErrorSource;
  componentStack?: string | null;
}

/** Arma el registro a guardar a partir de lo lanzado (Error o cualquier cosa). */
export function buildClientError(
  thrown: unknown,
  ctx: ErrorContext,
  env: { id: string; now: Date; appVersion: string },
): ClientErrorInput {
  const e = thrown instanceof Error ? thrown : null;
  const rawMessage = e ? `${e.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e.message}` : safeString(thrown);
  return {
    client_id: env.id,
    occurred_at: env.now.toISOString(),
    message: (cut(scrubText(rawMessage || 'Error sin mensaje'), MAX.message) ?? 'Error sin mensaje'),
    // Trazas: sin borrar números (las posiciones del bundle sirven para ubicar el código).
    stack: cut(e?.stack ? scrubText(e.stack, { numbers: false }) : null, MAX.stack),
    component_stack: cut(ctx.componentStack ? scrubText(ctx.componentStack, { numbers: false }) : null, MAX.component_stack),
    screen: cut(ctx.screen, MAX.screen),
    app_version: (env.appVersion || '?').slice(0, MAX.app_version),
    platform: 'android',
    fatal: ctx.fatal,
    source: e?.name === TEST_ERROR_NAME ? 'test' : ctx.source,
  };
}

function safeString(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

interface Row {
  id: string;
  occurred_at: string;
  message: string;
  stack: string | null;
  component_stack: string | null;
  screen: string | null;
  app_version: string;
  fatal: number;
  source: string;
}

/** Guarda el error y conserva solo los `max` más recientes. */
export async function insertClientError(db: SqlDb, r: ClientErrorInput, max = CLIENT_ERRORS_MAX_LOCAL): Promise<void> {
  await db.runAsync(
    `INSERT OR IGNORE INTO client_errors (id, occurred_at, message, stack, component_stack, screen, app_version, fatal, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.client_id,
    r.occurred_at,
    r.message,
    r.stack,
    r.component_stack,
    r.screen,
    r.app_version,
    r.fatal ? 1 : 0,
    r.source,
  );
  await db.runAsync(
    `DELETE FROM client_errors WHERE id NOT IN (
       SELECT id FROM client_errors ORDER BY occurred_at DESC, id DESC LIMIT ?)`,
    max,
  );
}

export async function listClientErrors(db: SqlDb, limit = CLIENT_ERRORS_MAX_LOCAL): Promise<ClientErrorInput[]> {
  const rows = await db.getAllAsync<Row>('SELECT * FROM client_errors ORDER BY occurred_at, id LIMIT ?', limit);
  return rows.map((r) => ({
    client_id: r.id,
    occurred_at: r.occurred_at,
    message: r.message,
    stack: r.stack,
    component_stack: r.component_stack,
    screen: r.screen,
    app_version: r.app_version,
    platform: 'android',
    fatal: r.fatal === 1,
    source: r.source as ClientErrorSource,
  }));
}

/**
 * Envía lo guardado en lotes de 10 (los más viejos primero); cada lote aceptado
 * se borra. Ante cualquier fallo (sin red, servidor viejo sin el endpoint → 404)
 * se detiene y lo pendiente queda para la próxima sincronización. El servidor es
 * idempotente por `client_id`: reenviar tras perder la respuesta no duplica.
 */
export async function flushClientErrors(
  db: SqlDb,
  post: (body: ClientErrorsRequest) => Promise<void>,
  maxBatches = 5,
): Promise<{ sent: number; failed: boolean }> {
  let sent = 0;
  for (let i = 0; i < maxBatches; i++) {
    const batch = await listClientErrors(db, CLIENT_ERRORS_PER_REQUEST);
    if (batch.length === 0) break;
    try {
      await post({ errors: batch });
    } catch {
      return { sent, failed: true };
    }
    const ids = batch.map((b) => b.client_id);
    await db.runAsync(`DELETE FROM client_errors WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
    sent += batch.length;
  }
  return { sent, failed: false };
}
