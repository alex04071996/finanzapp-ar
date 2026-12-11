import type * as SQLite from 'expo-sqlite';
import { migrateOfflineSchema } from '@/offline/schema';
import { openAppDatabase } from './secureDb';

// Base local de la app (SQLCipher, Fase 5) con el esquema offline (Fase 6-2:
// sync_pending + sync_cache; migra la cola vieja). Una sola conexión.
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let schemaError: string | null = null;

export const getSchemaError = (): string | null => schemaError;

export function getAppDb(): Promise<SQLite.SQLiteDatabase> {
  dbPromise ??= (async () => {
    const db = await openAppDatabase();
    try {
      const r = await migrateOfflineSchema(db);
      if (r.migratedLegacy > 0) console.log(`[appDb] cola vieja migrada: ${r.migratedLegacy} pendientes`);
      schemaError = null;
    } catch (e) {
      // La cola vieja queda intacta (ROLLBACK); se reintenta en el próximo arranque.
      schemaError = e instanceof Error ? e.message : String(e);
      console.warn('[appDb] migración del esquema offline pendiente:', schemaError);
    }
    return db;
  })();
  return dbPromise;
}
