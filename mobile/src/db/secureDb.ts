import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { DB_ENCRYPTED_KEY, DB_KEY_KEY } from '@/constants/config';

// ─────────────────────────────────────────────────────────────────────────
// Fase 5 — base local CIFRADA (SQLCipher, plugin `useSQLCipher` de expo-sqlite).
//  - Llave raw de 256 bits (expo-crypto, CSPRNG) generada una vez y guardada en
//    SecureStore; se aplica con PRAGMA key = "x'<64 hex>'" justo al abrir
//    (formato raw de SQLCipher: sin derivación de clave).
//  - Migración de la base vieja sin cifrar (cola offline) SIN perder pendientes:
//    ATTACH … KEY + sqlcipher_export + DETACH → se verifica la copia (mismos ids,
//    cipher_integrity_check) → solo entonces se borra la vieja. Si algo falla, la
//    cola sigue usando la vieja en esta sesión y se reintenta en el próximo arranque.
// ─────────────────────────────────────────────────────────────────────────

const PLAIN_DB = 'finanzapp.db';
const SECURE_DB = 'finanzapp-secure.db';

export interface DbStatus {
  encrypted: boolean;
  error: string | null; // motivo si la migración falló (se reintenta al arrancar)
}

let status: DbStatus = { encrypted: false, error: null };
export const getDbStatus = (): DbStatus => status;

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

async function getKeyHex(): Promise<string> {
  const stored = await SecureStore.getItemAsync(DB_KEY_KEY);
  if (stored && /^[0-9a-f]{64}$/.test(stored)) return stored;
  const key = toHex(await Crypto.getRandomBytesAsync(32));
  await SecureStore.setItemAsync(DB_KEY_KEY, key);
  return key;
}

async function openEncrypted(keyHex: string): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(SECURE_DB);
  await db.execAsync(`PRAGMA key = "x'${keyHex}'";`);
  // PRAGMA key no falla con una llave errónea: hay que leer algo para comprobarla.
  await db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master');
  return db;
}

async function deleteIfExists(name: string): Promise<void> {
  try {
    await SQLite.deleteDatabaseAsync(name);
  } catch {
    /* no existe (o ya se borró): nada que hacer */
  }
}

// Ids de los pendientes en la cola vieja (pending_operations, ≤ 1.4.0) y en la
// del motor nuevo (sync_pending, Fase 6-2): la copia cifrada debe tenerlos todos.
async function pendingIds(db: SQLite.SQLiteDatabase): Promise<string[]> {
  const ids: string[] = [];
  for (const table of ['pending_operations', 'sync_pending']) {
    const exists = await db.getFirstAsync<{ n: number }>(
      "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
      table,
    );
    if (!exists?.n) continue;
    const rows = await db.getAllAsync<{ id: string }>(`SELECT id FROM ${table}`);
    ids.push(...rows.map((r) => `${table}:${r.id}`));
  }
  return ids.sort();
}

async function migrate(keyHex: string): Promise<void> {
  await deleteIfExists(SECURE_DB); // restos de un intento previo fallido (la vieja sigue intacta)
  const plain = await SQLite.openDatabaseAsync(PLAIN_DB, { useNewConnection: true });
  let before: string[];
  try {
    before = await pendingIds(plain);
    const target = `${SQLite.defaultDatabaseDirectory}/${SECURE_DB}`.replace(/'/g, "''");
    await plain.execAsync(`ATTACH DATABASE '${target}' AS enc KEY "x'${keyHex}'";`);
    await plain.getFirstAsync("SELECT sqlcipher_export('enc')");
    await plain.execAsync('DETACH DATABASE enc;');
  } finally {
    await plain.closeAsync();
  }

  const enc = await openEncrypted(keyHex);
  try {
    const after = await pendingIds(enc);
    if (after.length !== before.length || after.some((id, i) => id !== before[i])) {
      throw new Error(`copia incompleta (${after.length} de ${before.length} pendientes)`);
    }
    const problems = await enc.getAllAsync('PRAGMA cipher_integrity_check');
    if (problems.length > 0) throw new Error('la verificación de integridad de la copia falló');
  } finally {
    await enc.closeAsync();
  }
}

// Abre la base local de la app (cifrada). Falla CERRADO (L-1, Fase 13-2): si algo falla —
// la migración, o incluso abrir la base YA cifrada (llave corrupta, disco lleno...) — nunca
// se abre ni se escribe `finanzapp.db` (plana): se relanza el error (deja el motivo en
// getDbStatus() antes) y quien llama no recibe ninguna base con la que seguir. Antes caía
// de vuelta a la plana para "no perder la cola", pero eso dejaba escribir datos SIN cifrar
// (o, si la plana ya no existía tras una migración vieja exitosa, abría una plana nueva
// VACÍA en silencio). Se reintenta solo en el siguiente arranque de la app (RootLayout).
export async function openAppDatabase(): Promise<SQLite.SQLiteDatabase> {
  try {
    const keyHex = await getKeyHex();
    if ((await SecureStore.getItemAsync(DB_ENCRYPTED_KEY)) !== '1') {
      await migrate(keyHex);
      // Se marca ANTES de borrar la vieja: si el borrado no llega a ocurrir, el
      // próximo arranque no re-migra (no sobrescribe la cifrada con una vieja vacía).
      await SecureStore.setItemAsync(DB_ENCRYPTED_KEY, '1');
    }
    // Verificada y marcada la copia: la base sin cifrar sobra (idempotente).
    await deleteIfExists(PLAIN_DB);
    const db = await openEncrypted(keyHex);
    status = { encrypted: true, error: null };
    return db;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    status = { encrypted: false, error: message };
    console.warn('[secureDb] cifrado pendiente; se reintenta en el siguiente arranque:', message);
    throw e;
  }
}
