import { DatabaseSync } from 'node:sqlite';
import type { SqlDb, SqlParam } from '../types';

// Adaptador de pruebas: la API async de expo-sqlite sobre node:sqlite (mismo
// motor SQLite, mismo SQL).
export function nodeSqlDb(path = ':memory:'): SqlDb & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  return {
    raw,
    async execAsync(source: string) {
      raw.exec(source);
    },
    async runAsync(source: string, ...params: SqlParam[]) {
      const r = raw.prepare(source).run(...params);
      return { changes: Number(r.changes) };
    },
    async getAllAsync<T>(source: string, ...params: SqlParam[]) {
      return raw.prepare(source).all(...params).map((r: object) => ({ ...r })) as T[];
    },
    async getFirstAsync<T>(source: string, ...params: SqlParam[]) {
      const r = raw.prepare(source).get(...params);
      return (r ? { ...r } : null) as T | null;
    },
  };
}
