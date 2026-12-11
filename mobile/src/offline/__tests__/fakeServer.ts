import type { RefreshOutcome, SendResult } from '../engine';
import type { PendingOp } from '../types';

// Servidor simulado con la idempotencia de la Fase 6-1: misma clave + mismo
// cuerpo → misma respuesta sin repetir; misma clave + otro cuerpo → 422. Cada
// llamada consume un paso del guion (por defecto, 'ok').
export type Step =
  | 'ok'
  | 'network' // sin respuesta y SIN procesar
  | 'lost' // procesa y la respuesta se pierde (red)
  | 'e500'
  | 'in_progress' // 409 IDEMPOTENCY_IN_PROGRESS
  | { status: number; code?: string; message?: string | string[] };

export class FakeServer {
  script: Step[] = [];
  tokenValid = true;
  refreshWith: RefreshOutcome = 'ok';
  refreshCalls = 0;
  calls: { id: string; endpoint: string }[] = [];
  records: { key: string; endpoint: string; body: string }[] = [];
  private keys = new Map<string, string>(); // clave → cuerpo

  send = async (op: PendingOp): Promise<SendResult> => {
    this.calls.push({ id: op.id, endpoint: op.endpoint });
    if (!this.tokenValid) return { kind: 'http', status: 401, message: 'Unauthorized' };
    const step = this.script.shift() ?? 'ok';
    if (step === 'network') return { kind: 'network', message: 'Network Error' };
    if (step === 'e500') return { kind: 'http', status: 500, message: 'Internal server error' };
    if (step === 'in_progress') {
      return { kind: 'http', status: 409, code: 'IDEMPOTENCY_IN_PROGRESS', message: 'Hay otra petición con la misma clave en curso; reintenta' };
    }
    if (typeof step === 'object') {
      const m = step.message;
      return { kind: 'http', status: step.status, code: step.code, message: Array.isArray(m) ? m.join('. ') : m };
    }
    const prev = this.keys.get(op.id);
    if (prev !== undefined && prev !== op.body) {
      return { kind: 'http', status: 422, code: 'IDEMPOTENCY_MISMATCH', message: 'La clave de idempotencia ya se usó con otra petición' };
    }
    if (prev === undefined) {
      this.keys.set(op.id, op.body);
      this.records.push({ key: op.id, endpoint: op.endpoint, body: op.body });
    }
    if (step === 'lost') return { kind: 'network', message: 'timeout of 10000ms exceeded' };
    return { kind: 'ok', status: 201 };
  };

  refresh = async (): Promise<RefreshOutcome> => {
    this.refreshCalls++;
    if (this.refreshWith === 'ok') this.tokenValid = true;
    return this.refreshWith;
  };
}
