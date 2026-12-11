import { Injectable } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { ClientErrorItem, ClientErrorListResponse, ClientErrorsResponse } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import type { ClientErrorDto } from './dto/client-errors.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — registro de errores del APK. El cliente ya limpia el texto (montos,
// tokens, correos); aquí se recorta de nuevo por si un cliente viejo o
// defectuoso manda de más. Idempotente por (usuario, client_id).
// Retención: 90 días + tope de 500 por usuario (lo más viejo se borra primero).
// ─────────────────────────────────────────────────────────────────────────

export const CLIENT_ERROR_RETENTION_DAYS = 90;
export const CLIENT_ERROR_MAX_PER_USER = 500;

const cut = (s: string | null | undefined, n: number): string | null => (s == null ? null : s.slice(0, n));

type Row = {
  id: string;
  clientId: string;
  occurredAt: Date;
  receivedAt: Date;
  message: string;
  stack: string | null;
  componentStack: string | null;
  screen: string | null;
  appVersion: string;
  platform: string;
  fatal: boolean;
  source: string;
};

export function serializeClientError(r: Row): ClientErrorItem {
  return {
    id: r.id,
    client_id: r.clientId,
    occurred_at: r.occurredAt.toISOString(),
    received_at: r.receivedAt.toISOString(),
    message: r.message,
    stack: r.stack,
    component_stack: r.componentStack,
    screen: r.screen,
    app_version: r.appVersion,
    platform: r.platform as ClientErrorItem['platform'],
    fatal: r.fatal,
    source: r.source as ClientErrorItem['source'],
  };
}

@Injectable()
export class ClientErrorsService {
  constructor(private readonly prisma: PrismaService) {}

  async record(userId: string, errors: ClientErrorDto[]): Promise<ClientErrorsResponse> {
    const res = await this.prisma.clientError.createMany({
      data: errors.map((e) => ({
        userId,
        clientId: e.client_id,
        occurredAt: new Date(e.occurred_at),
        message: e.message.slice(0, 500),
        stack: cut(e.stack, 4000),
        componentStack: cut(e.component_stack, 2000),
        screen: cut(e.screen, 200),
        appVersion: e.app_version.slice(0, 20),
        platform: e.platform,
        fatal: e.fatal,
        source: e.source,
      })),
      skipDuplicates: true,
    });
    if (res.count > 0) await enforceClientErrorCap(this.prisma, userId);
    return { accepted: res.count };
  }

  async list(userId: string, limit = 200): Promise<ClientErrorListResponse> {
    const rows = await this.prisma.clientError.findMany({
      where: { userId },
      orderBy: [{ occurredAt: 'desc' }, { receivedAt: 'desc' }],
      take: Math.min(Math.max(limit, 1), 200),
    });
    return {
      items: rows.map(serializeClientError),
      retention_days: CLIENT_ERROR_RETENTION_DAYS,
      max_per_user: CLIENT_ERROR_MAX_PER_USER,
    };
  }
}

/** Deja solo los `max` más recientes del usuario (por fecha de recepción). */
export async function enforceClientErrorCap(
  prisma: Pick<PrismaClient, 'clientError'>,
  userId: string,
  max = CLIENT_ERROR_MAX_PER_USER,
): Promise<number> {
  const keep = await prisma.clientError.findMany({
    where: { userId },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    skip: max - 1,
    take: 1,
    select: { receivedAt: true, id: true },
  });
  if (keep.length === 0) return 0;
  const edge = keep[0];
  const res = await prisma.clientError.deleteMany({
    where: {
      userId,
      OR: [{ receivedAt: { lt: edge.receivedAt } }, { receivedAt: edge.receivedAt, id: { lt: edge.id } }],
    },
  });
  return res.count;
}

/** Job de 03:30: borra lo de más de 90 días (por fecha de recepción). */
export async function cleanupClientErrors(
  prisma: Pick<PrismaClient, 'clientError'>,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - CLIENT_ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const res = await prisma.clientError.deleteMany({ where: { receivedAt: { lt: cutoff } } });
  return res.count;
}
