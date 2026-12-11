import type { PendingOp } from './types';

// Fase 10b-1 — endpoints de confirmar/omitir un dividendo esperado y la clave
// "<casa>:<emisora>:<YYYY-MM>" de un pendiente de la cola (puro: sin cliente HTTP).
export const confirmDividendEndpoint = (brokerId: string) => `/api/brokers/${brokerId}/expected-dividends/confirm`;
export const skipDividendEndpoint = (brokerId: string) => `/api/brokers/${brokerId}/expected-dividends/skip`;
export const DIVIDEND_ENDPOINT = /^\/api\/brokers\/([^/]+)\/expected-dividends\/(confirm|skip)$/;

export function dividendKeyOf(op: Pick<PendingOp, 'endpoint' | 'body'>): string | null {
  const m = DIVIDEND_ENDPOINT.exec(op.endpoint);
  if (!m) return null;
  try {
    const b = JSON.parse(op.body) as { instrument_id?: unknown; month?: unknown };
    return typeof b.instrument_id === 'string' && typeof b.month === 'string' ? `${m[1]}:${b.instrument_id}:${b.month}` : null;
  } catch {
    return null;
  }
}
