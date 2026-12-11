import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type IdempotencyKey, type PrismaClient } from '@prisma/client';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { codeOf, idempotencyInProgress, idempotencyMismatch, validationError } from '../rejection';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-1 — idempotencia de los registros (cabecera `Idempotency-Key`).
// Contrato: common.d.ts ("Idempotencia"). Flujo con clave:
//  1. Fuera de la transacción: si la clave ya existe → misma respuesta (hash
//     igual) o 422 IDEMPOTENCY_MISMATCH (hash distinto). No se toca nada más.
//  2. Dentro de la MISMA transacción que la operación (scope.begin, lo primero):
//     lock asesor no bloqueante por (usuario, clave) → 409 IDEMPOTENCY_IN_PROGRESS
//     si otra petición la tiene; se vuelve a buscar la clave (carrera en la que
//     la otra terminó justo antes) → repetición.
//  3. scope.commit inserta la clave con la respuesta 2xx en esa transacción:
//     operación y clave se confirman (o se deshacen) juntas. Un rechazo no deja
//     clave, así que corregir y reenviar con la misma clave funciona.
// Sin clave: run(undefined) → comportamiento de siempre.
// ─────────────────────────────────────────────────────────────────────────

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const REPLAYED_HEADER = 'Idempotent-Replayed';
export const IDEMPOTENCY_RETENTION_DAYS = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tx = Prisma.TransactionClient;

// Lo que reciben los servicios: begin() al abrir su transacción y commit() con
// el cuerpo de la respuesta justo antes de confirmarla.
export interface IdempotencyScope {
  begin(tx: Tx): Promise<void>;
  commit(tx: Tx, body: unknown): Promise<void>;
}

// La petición tal como llega (Express): cabecera, método, ruta y cuerpo crudo.
export type IdempotentRequest = Pick<Request, 'headers' | 'method' | 'originalUrl' | 'body'>;
export type IdempotentResponse = Pick<Response, 'status' | 'setHeader'>;

class Replay extends Error {
  constructor(readonly row: IdempotencyKey) {
    super('idempotent replay');
  }
}

// JSON canónico (llaves ordenadas): el mismo cuerpo con otro orden de llaves es
// la misma petición.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

// Fase U-1: Express 5 deja `req.body` en undefined cuando la petición no trae
// cuerpo (Express 4 daba {}); se normaliza para que una clave guardada antes del
// upgrade siga coincidiendo al reintentar.
export function requestHash(endpoint: string, body: unknown): string {
  return createHash('sha256').update(`${endpoint}\n${canonicalJson(body ?? {})}`).digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async execute<T>(
    userId: string,
    req: IdempotentRequest,
    res: IdempotentResponse,
    run: (scope?: IdempotencyScope) => Promise<T>,
  ): Promise<T> {
    const raw = req.headers[IDEMPOTENCY_HEADER];
    if (raw === undefined) return run(undefined);
    if (typeof raw !== 'string' || !UUID_RE.test(raw.trim())) {
      throw validationError('Idempotency-Key debe ser un UUID');
    }
    const key = raw.trim().toLowerCase();
    const endpoint = `${req.method.toUpperCase()} ${req.originalUrl.split('?')[0]}`.slice(0, 200);
    const hash = requestHash(endpoint, req.body);

    const replay = (row: IdempotencyKey): T => {
      if (row.requestHash !== hash) throw idempotencyMismatch();
      res.status(row.responseStatus);
      res.setHeader(REPLAYED_HEADER, 'true');
      return row.responseBody as T;
    };
    const find = (db: Tx | PrismaClient) =>
      db.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });

    const existing = await find(this.prisma);
    if (existing) return replay(existing);

    const scope: IdempotencyScope = {
      async begin(tx) {
        const lockKey = `${userId}:${key}`;
        const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${lockKey}::text, 0)) AS locked`;
        if (!locked) throw idempotencyInProgress();
        const row = await find(tx);
        if (row) throw new Replay(row);
      },
      async commit(tx, body) {
        await tx.idempotencyKey.create({
          data: {
            userId,
            key,
            endpoint,
            requestHash: hash,
            responseStatus: HttpStatus.CREATED,
            // Ida y vuelta por JSON: se guarda exactamente lo que recibe el cliente.
            responseBody: JSON.parse(JSON.stringify(body ?? null)) as Prisma.InputJsonValue,
          },
        });
      },
    };

    try {
      return await run(scope);
    } catch (e) {
      if (e instanceof Replay) return replay(e.row);
      // Respaldo: el índice único ganó la carrera (no debería pasar con el lock).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const row = await find(this.prisma);
        if (row) return replay(row);
      }
      if (codeOf(e) === 'IDEMPOTENCY_IN_PROGRESS') res.setHeader('Retry-After', '1');
      throw e;
    }
  }
}

// Limpieza diaria (job de 03:30, junto a las sesiones): claves de más de 30 días.
export async function cleanupIdempotencyKeys(
  prisma: Pick<PrismaClient, 'idempotencyKey'>,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - IDEMPOTENCY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const res = await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return res.count;
}
