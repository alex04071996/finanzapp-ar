import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ClientErrorsDto, type ClientErrorDto } from './dto/client-errors.dto';
import { ClientErrorsService, cleanupClientErrors, enforceClientErrorCap } from './client-errors.service';

// ─────────────────────────────────────────────────────────────────────────
// Fix C1 — registro de errores del APK: validación del body, idempotencia por
// client_id, tope por usuario y limpieza de 90 días. La parte de BD corre contra
// la de DESARROLLO con un usuario desechable `zz_ce_*` (se borra en cascada).
// ─────────────────────────────────────────────────────────────────────────

const err = (over: Partial<ClientErrorDto> = {}): ClientErrorDto => ({
  client_id: randomUUID(),
  occurred_at: '2026-11-26T16:01:17.128Z',
  message: 'Rendered more hooks than during the previous render.',
  stack: 'updateRef@1:670354\nCardDetailScreen@1:1505746',
  component_stack: '\n    at CardDetailScreen',
  screen: '(app)/credit/[cardId]',
  app_version: '1.8.1',
  platform: 'android',
  fatal: false,
  source: 'boundary',
  ...over,
});
const invalid = (body: unknown) =>
  validateSync(plainToInstance(ClientErrorsDto, body), { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);

describe('Fix C1 — DTO de POST /api/client-errors', () => {
  it('acepta hasta 10; rechaza vacío, 11, textos largos, plataforma u origen desconocidos y fecha inválida', () => {
    expect(invalid({ errors: [err(), err({ stack: null, component_stack: null, screen: null })] })).toEqual([]);
    expect(invalid({ errors: [] })).toEqual(['errors']);
    expect(invalid({ errors: Array.from({ length: 11 }, () => err()) })).toEqual(['errors']);
    expect(invalid({ errors: [err({ message: 'x'.repeat(501) })] })).toEqual(['errors']);
    expect(invalid({ errors: [err({ stack: 'x'.repeat(4001) })] })).toEqual(['errors']);
    expect(invalid({ errors: [err({ platform: 'ios' as never })] })).toEqual(['errors']);
    expect(invalid({ errors: [err({ source: 'otro' as never })] })).toEqual(['errors']);
    expect(invalid({ errors: [err({ occurred_at: 'ayer' })] })).toEqual(['errors']);
    expect(invalid({ errors: [err({ client_id: 'no-uuid' })] })).toEqual(['errors']);
  });
});

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_ce_';

(RUN ? describe : describe.skip)('Fix C1 — errores de la app (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const service = new ClientErrorsService(prisma);
  let userId = '';
  let otherId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
    otherId = (await prisma.user.create({ data: { username: `${PREFIX}o${Date.now()}`, passwordHash: 'x' } })).id;
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  it('guardar es idempotente por client_id; cada usuario ve solo lo suyo, lo más reciente primero', async () => {
    const a = err({ occurred_at: '2026-11-26T10:00:00.000Z' });
    const b = err({ occurred_at: '2026-11-26T11:00:00.000Z', fatal: true, source: 'global' });
    expect(await service.record(userId, [a, b])).toEqual({ accepted: 2 });
    expect(await service.record(userId, [a, b])).toEqual({ accepted: 0 }); // reenvío tras perder la respuesta
    expect(await service.record(otherId, [a])).toEqual({ accepted: 1 }); // mismo client_id, otro usuario
    const list = await service.list(userId);
    expect(list.retention_days).toBe(90);
    expect(list.max_per_user).toBe(500);
    expect(list.items.map((i) => i.client_id)).toEqual([b.client_id, a.client_id]);
    expect(list.items[0]).toMatchObject({ fatal: true, source: 'global', screen: '(app)/credit/[cardId]', app_version: '1.8.1' });
    expect(typeof list.items[0].received_at).toBe('string');
  });

  it('tope por usuario: se conservan los más recientes; limpieza: borra lo recibido hace > 90 días', async () => {
    await prisma.clientError.deleteMany({ where: { userId } });
    const base = Date.parse('2026-11-01T00:00:00Z');
    await prisma.clientError.createMany({
      data: Array.from({ length: 6 }, (_, i) => ({
        userId, clientId: randomUUID(), occurredAt: new Date(base), receivedAt: new Date(base + i * 1000),
        message: `e${i}`, appVersion: '1.8.1', platform: 'android', source: 'boundary',
      })),
    });
    expect(await enforceClientErrorCap(prisma, userId, 4)).toBe(2);
    const left = await prisma.clientError.findMany({ where: { userId }, orderBy: { receivedAt: 'asc' } });
    expect(left.map((r) => r.message)).toEqual(['e2', 'e3', 'e4', 'e5']);

    await prisma.clientError.updateMany({ where: { userId, message: { in: ['e2', 'e3'] } }, data: { receivedAt: new Date('2026-08-01T00:00:00Z') } });
    expect(await cleanupClientErrors(prisma, new Date('2026-11-26T00:00:00Z'))).toBeGreaterThanOrEqual(2);
    expect((await prisma.clientError.findMany({ where: { userId } })).map((r) => r.message).sort()).toEqual(['e4', 'e5']);
  });

  it('la BD rechaza plataforma u origen fuera de la lista (CHECK)', async () => {
    await expect(
      prisma.clientError.create({
        data: { userId, clientId: randomUUID(), occurredAt: new Date(), message: 'x', appVersion: '1', platform: 'ios', source: 'boundary' },
      }),
    ).rejects.toThrow();
  });
});
