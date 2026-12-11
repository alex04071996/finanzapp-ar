import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../strategies/jwt.strategy';
import {
  activityWriteWindowMs,
  SessionActivityService,
} from './session-activity.service';

const MIN = 60_000;

function webUser(over: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'u1',
    username: 'admin',
    createdAt: new Date(),
    sessionId: 's1',
    deviceType: 'web',
    ...over,
  };
}

function setup(session: {
  idleMs: number;
  reauthRequired?: boolean;
  timeout?: number;
  userId?: string;
  expired?: boolean;
} | null) {
  const now = Date.now();
  const row = session && {
    id: 's1',
    userId: session.userId ?? 'u1',
    expiresAt: new Date(now + (session.expired ? -1000 : 7 * 24 * 3600 * 1000)),
    lastActivityAt: new Date(now - session.idleMs),
    reauthRequired: session.reauthRequired ?? false,
    user: { reauthTimeoutMinutes: session.timeout ?? 30 },
  };
  const prisma = {
    session: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const svc = new SessionActivityService(prisma as unknown as PrismaService);
  return { svc, prisma };
}

const GET = { method: 'GET', background: false, skipReauth: false };
const POST = { method: 'POST', background: false, skipReauth: false };

describe('SessionActivityService (confirmación de contraseña, Fase 3a)', () => {
  it('sesiones móviles: exentas del bloqueo de reauth, ni siquiera consulta la BD para eso', async () => {
    const { svc, prisma } = setup({ idleMs: 10 * 60 * MIN });
    await expect(
      svc.enforce(webUser({ deviceType: 'mobile' }), POST),
    ).resolves.toBeUndefined();
    expect(prisma.session.findUnique).not.toHaveBeenCalled();
  });

  // Fase 13-2 (M-1/L-5): las sesiones móviles SÍ registran actividad ahora
  // (para la expiración por inactividad de 14 días), sin el bloqueo de reauth.
  describe('móvil: registro de actividad (M-1/L-5), sin bloqueo de reauth', () => {
    it('actualiza last_activity_at de forma condicional y atómica (sin leer la sesión antes)', async () => {
      const { svc, prisma } = setup({ idleMs: 10 * 60 * MIN });
      await svc.enforce(webUser({ deviceType: 'mobile' }), POST);
      expect(prisma.session.findUnique).not.toHaveBeenCalled();
      expect(prisma.session.updateMany).toHaveBeenCalledTimes(1);
      const arg = prisma.session.updateMany.mock.calls[0][0];
      expect(arg.where.id).toBe('s1');
      expect(arg.where.lastActivityAt.lt).toBeInstanceOf(Date);
      expect(arg.data.lastActivityAt).toBeInstanceOf(Date);
    });

    it('X-Background: 1 no escribe actividad', async () => {
      const { svc, prisma } = setup({ idleMs: 10 * 60 * MIN });
      await svc.enforce(webUser({ deviceType: 'mobile' }), { ...POST, background: true });
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    });

    it('nunca bloquea una mutación móvil (sin reauth en esta fase, aunque esté "inactiva")', async () => {
      const { svc } = setup({ idleMs: 999 * MIN });
      await expect(svc.enforce(webUser({ deviceType: 'mobile' }), POST)).resolves.toBeUndefined();
    });

    it('sin sessionId (token anterior sin sid): sigue exenta, no llama updateMany', async () => {
      const { svc, prisma } = setup({ idleMs: 10 * 60 * MIN });
      await svc.enforce(webUser({ deviceType: 'mobile', sessionId: null }), POST);
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    });
  });

  it('tokens anteriores sin sid: exentos (compatibilidad)', async () => {
    const { svc, prisma } = setup({ idleMs: 10 * 60 * MIN });
    await svc.enforce(webUser({ sessionId: null, deviceType: null }), POST);
    expect(prisma.session.findUnique).not.toHaveBeenCalled();
  });

  it('sesión web revocada (logout) o ajena o expirada → 401', async () => {
    await expect(setup(null).svc.enforce(webUser(), GET)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      setup({ idleMs: 0, userId: 'otro' }).svc.enforce(webUser(), GET),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      setup({ idleMs: 0, expired: true }).svc.enforce(webUser(), GET),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('inactividad > timeout: marca reauth_required pero PERMITE leer (GET)', async () => {
    const { svc, prisma } = setup({ idleMs: 31 * MIN, timeout: 30 });
    await expect(svc.enforce(webUser(), GET)).resolves.toBeUndefined();
    expect(prisma.session.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { reauthRequired: true },
    });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'inactividad > timeout: %s → 403 REAUTH_REQUIRED',
    async (method) => {
      const { svc } = setup({ idleMs: 31 * MIN, timeout: 30 });
      const err = await svc
        .enforce(webUser(), { method, background: false, skipReauth: false })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({
        statusCode: 403,
        code: 'REAUTH_REQUIRED',
      });
    },
  );

  it('flag ya activo: sigue bloqueando mutaciones aunque haya actividad reciente', async () => {
    const { svc } = setup({ idleMs: 5_000, reauthRequired: true });
    await expect(svc.enforce(webUser(), POST)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rutas con @SkipReauth (logout, reauth) no se bloquean', async () => {
    const { svc } = setup({ idleMs: 5_000, reauthRequired: true });
    await expect(
      svc.enforce(webUser(), { ...POST, skipReauth: true }),
    ).resolves.toBeUndefined();
  });

  it('dentro del timeout: mutación permitida', async () => {
    const { svc, prisma } = setup({ idleMs: 5 * MIN, timeout: 30 });
    await expect(svc.enforce(webUser(), POST)).resolves.toBeUndefined();
    expect(prisma.session.update).not.toHaveBeenCalled();
  });

  it('timeout 0 = desactivado: nunca marca ni bloquea', async () => {
    const { svc, prisma } = setup({ idleMs: 999 * MIN, timeout: 0 });
    await expect(svc.enforce(webUser(), POST)).resolves.toBeUndefined();
    expect(prisma.session.update).not.toHaveBeenCalled();
    const flagged = setup({ idleMs: 0, timeout: 0, reauthRequired: true });
    await expect(flagged.svc.enforce(webUser(), POST)).resolves.toBeUndefined();
  });

  it('X-Background: 1 NO actualiza last_activity_at (pero sí evalúa la inactividad)', async () => {
    const { svc, prisma } = setup({ idleMs: 31 * MIN, timeout: 30 });
    await svc.enforce(webUser(), { ...GET, background: true });
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
    expect(prisma.session.update).toHaveBeenCalled(); // flag marcado igualmente
  });

  it('actividad: como máximo una escritura por minuto (condicional y atómica)', async () => {
    const reciente = setup({ idleMs: 20_000, timeout: 30 });
    await reciente.svc.enforce(webUser(), GET);
    expect(reciente.prisma.session.updateMany).not.toHaveBeenCalled();

    const vieja = setup({ idleMs: 90_000, timeout: 30 });
    await vieja.svc.enforce(webUser(), GET);
    expect(vieja.prisma.session.updateMany).toHaveBeenCalledTimes(1);
    const arg = vieja.prisma.session.updateMany.mock.calls[0][0];
    expect(arg.where.id).toBe('s1');
    expect(arg.where.lastActivityAt.lt).toBeInstanceOf(Date);
  });

  it('ventana de escritura: 60 s, o la mitad del timeout si es muy corto', () => {
    expect(activityWriteWindowMs(30)).toBe(60_000);
    expect(activityWriteWindowMs(15)).toBe(60_000);
    expect(activityWriteWindowMs(1)).toBe(30_000);
    expect(activityWriteWindowMs(0)).toBe(60_000);
  });

  it('clearReauth limpia el flag y cuenta como actividad', async () => {
    const { svc, prisma } = setup({ idleMs: 0 });
    await svc.clearReauth('s1', 'u1');
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', userId: 'u1' },
      data: { reauthRequired: false, lastActivityAt: expect.any(Date) },
    });
  });
});
