// Fase 11-1 — endpoints de los registros de ingresos extra que admiten cola sin
// conexión (Idempotency-Key) y el trabajo de un cobro pendiente (puro: sin cliente HTTP).
export const jobPaymentEndpoint = (jobId: string) => `/api/jobs/${jobId}/payments`;
export const QUICK_SALE_ENDPOINT = '/api/jobs/quick-sale';
export const JOB_PAYMENT_ENDPOINT = /^\/api\/jobs\/([^/]+)\/payments$/;

export function jobIdOf(endpoint: string): string | null {
  return JOB_PAYMENT_ENDPOINT.exec(endpoint)?.[1] ?? null;
}
