import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─────────────────────────────────────────────────────────────────────────
// L-1 (Fase 13-2): secureDb.ts debe fallar CERRADO — si algo falla (migración, o
// abrir la base YA cifrada), nunca se abre ni se escribe `finanzapp.db` (plana).
// Antes, el catch volvía a `SQLite.openDatabaseAsync(PLAIN_DB)` como refugio; esa
// llamada ya no debe ocurrir en ningún camino de fallo — se verifica contando las
// llamadas a `openDatabaseAsync` (el único openDatabaseAsync válido en un fallo es
// el que hace migrate() para LEER la plana al intentar copiarla, nunca uno nuevo
// después de que falla).
// ─────────────────────────────────────────────────────────────────────────

const openDatabaseAsync = vi.fn();
const deleteDatabaseAsync = vi.fn(async (_name: string) => undefined);

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: (name: string, opts?: { useNewConnection?: boolean }) => openDatabaseAsync(name, opts),
  deleteDatabaseAsync: (name: string) => deleteDatabaseAsync(name),
  defaultDatabaseDirectory: '/fake-dir',
}));

const secureStore = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => secureStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    secureStore.set(k, v);
  },
}));

vi.mock('expo-crypto', () => ({
  getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(7),
}));

function fakeDb(overrides: Partial<Record<'execAsync' | 'getFirstAsync' | 'getAllAsync' | 'closeAsync', unknown>> = {}) {
  return {
    execAsync: vi.fn(async () => undefined),
    getFirstAsync: vi.fn(async () => ({ n: 0 })), // sin pending_operations/sync_pending: pendingIds() vacío
    getAllAsync: vi.fn(async () => []), // PRAGMA cipher_integrity_check: sin problemas
    closeAsync: vi.fn(async () => undefined),
    ...overrides,
  };
}

beforeEach(() => {
  openDatabaseAsync.mockReset();
  deleteDatabaseAsync.mockClear();
  secureStore.clear();
});

describe('secureDb — L-1, falla cerrado', () => {
  it('migración exitosa: abre la cifrada, marca el estado y borra la plana (sin fallback)', async () => {
    const plain = fakeDb();
    const enc = fakeDb();
    openDatabaseAsync.mockImplementation(async (name: string) => (name === 'finanzapp.db' ? plain : enc));

    const { openAppDatabase, getDbStatus } = await import('./secureDb');
    const db = await openAppDatabase();

    expect(db).toBe(enc);
    expect(getDbStatus()).toEqual({ encrypted: true, error: null });
    expect(deleteDatabaseAsync).toHaveBeenCalledWith('finanzapp.db');
  });

  it('la migración falla a mitad (ATTACH/export): rechaza, NUNCA abre la plana como refugio', async () => {
    const plain = fakeDb({
      execAsync: vi.fn(async (sql: string) => {
        if (sql.includes('ATTACH DATABASE')) throw new Error('disco lleno');
      }),
    });
    openDatabaseAsync.mockImplementation(async () => plain); // solo se pide la plana en este camino

    const { openAppDatabase, getDbStatus } = await import('./secureDb');
    await expect(openAppDatabase()).rejects.toThrow('disco lleno');

    expect(getDbStatus()).toEqual({ encrypted: false, error: 'disco lleno' });
    // Única llamada a openDatabaseAsync: la que migrate() hace para LEER la plana.
    // Si hubiera un refugio tras el fallo, habría una segunda llamada con 'finanzapp.db'.
    expect(openDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(openDatabaseAsync).toHaveBeenCalledWith('finanzapp.db', { useNewConnection: true });
  });

  it('migración ya marcada, pero abrir la cifrada falla (llave corrupta): rechaza sin tocar la plana', async () => {
    secureStore.set('finanzapp_db_encrypted', '1'); // ya migrada en un arranque anterior
    secureStore.set('finanzapp_db_key', 'a'.repeat(64));
    const enc = fakeDb({
      getFirstAsync: vi.fn(async () => {
        throw new Error('llave inválida');
      }),
    });
    openDatabaseAsync.mockImplementation(async () => enc);

    const { openAppDatabase, getDbStatus } = await import('./secureDb');
    await expect(openAppDatabase()).rejects.toThrow('llave inválida');

    expect(getDbStatus()).toEqual({ encrypted: false, error: 'llave inválida' });
    // migrate() no corre (ya estaba marcada): la ÚNICA apertura es la de la base cifrada.
    // Sin fallback, openDatabaseAsync nunca se llama con 'finanzapp.db' (la plana).
    expect(openDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(openDatabaseAsync).not.toHaveBeenCalledWith('finanzapp.db');
  });
});
