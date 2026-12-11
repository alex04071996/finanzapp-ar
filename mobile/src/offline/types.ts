import type { RejectionCode } from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-2 — tipos del offline del móvil (sin dependencias de React Native:
// el motor, el esquema y los selectores se prueban en Node con vitest).
// ─────────────────────────────────────────────────────────────────────────

// Subconjunto de la API de expo-sqlite (SQLiteDatabase) que usa el offline. En
// las pruebas lo implementa un adaptador sobre node:sqlite.
export type SqlParam = string | number | null;
export interface SqlDb {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: SqlParam[]): Promise<{ changes: number }>;
  getAllAsync<T>(source: string, ...params: SqlParam[]): Promise<T[]>;
  getFirstAsync<T>(source: string, ...params: SqlParam[]): Promise<T | null>;
}

// Estados de un pendiente (decisión c de la Fase 6):
//  pendiente   → en cola; se enviará en la próxima sincronización.
//  enviando    → petición en vuelo (si la app muere aquí, vuelve a pendiente:
//                se reenvía con la MISMA Idempotency-Key, sin duplicar).
//  por_revisar → el servidor lo rechazó (4xx con code) o es demasiado viejo;
//                espera al usuario (corregir y reenviar, o descartar). Nunca
//                se elimina solo.
export type PendingStatus = 'pendiente' | 'enviando' | 'por_revisar';

// Los 5 registros que admiten offline (decisión de la Fase 6). `legacy`: algo de
// la cola vieja que no encaja (se conserva y se envía tal cual).
export type PendingType =
  | 'credit_purchase'
  | 'debit_expense'
  | 'debit_deposit'
  | 'card_payment'
  | 'transfer'
  | 'recurring_confirm' // Fase 8a-1: confirmar una ocurrencia recurrente
  | 'recurring_skip' // Fase 8a-1: omitirla
  | 'dividend_confirm' // Fase 10b-1: confirmar un dividendo esperado (neto real a la casa de bolsa)
  | 'dividend_skip' // Fase 10b-1: omitirlo
  | 'job_payment' // Fase 11-1: cobro de un trabajo abierto (neto a una cuenta de débito)
  | 'job_quick_sale' // Fase 11-1: venta rápida (trabajo + cobro en un paso; 11-2: servicio o artículo)
  | 'legacy';

// Motivos locales además de los del servidor (RejectionCode):
//  STALE_PENDING     → lleva más de 25 días sin enviarse (la clave del servidor
//                      dura 30; reenviarlo a ciegas podría duplicarlo).
//  UNKNOWN_REJECTION → 4xx sin `code` (no debería pasar en los 4 registros).
export type OfflineErrorCode = RejectionCode | 'STALE_PENDING' | 'UNKNOWN_REJECTION';

export interface PendingOp {
  id: string; // UUID = Idempotency-Key
  user_id: string | null; // null = heredado de la cola vieja (se adopta al sincronizar)
  type: PendingType;
  method: string;
  endpoint: string;
  body: string; // JSON
  created_at: string; // ISO
  status: PendingStatus;
  attempts: number;
  last_error_code: string | null;
  last_error_message: string | null;
  last_attempt_at: string | null;
}

export interface PendingCounts {
  pendiente: number;
  por_revisar: number;
}
