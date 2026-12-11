import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DeviceType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { PrismaService } from '../prisma/prisma.service';
import type { UsersService } from '../users/users.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { hashToken } from '../common/token-hash';
import { AuthService } from './auth.service';
import type { SessionActivityService } from './session/session-activity.service';

// Flujo de sesión y confirmación de contraseña (Fase 3a).

const jwt = new JwtService({ secret: 'test-secret' });
const PASSWORD = 'correcta-123';

async function setup() {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const dbUser = { id: 'u1', username: 'admin', passwordHash, failedLoginCount: 0, failedLoginAt: null as Date | null };
  const prisma = {
    // Fase 4: el login escribe en una transacción (limpieza + reemplazo + create).
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    user: { findUnique: jest.fn().mockResolvedValue(dbUser), update: jest.fn().mockResolvedValue({}) },
    session: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    securityQuestion: { count: jest.fn().mockResolvedValue(3) },
  };
  const users = { findByUsernameOrEmail: jest.fn().mockResolvedValue(dbUser) };
  const activity = { clearReauth: jest.fn().mockResolvedValue(undefined) };
  const notifications = { send: jest.fn().mockResolvedValue({}), sendNewDeviceLogin: jest.fn().mockResolvedValue({}) };
  const svc = new AuthService(
    prisma as unknown as PrismaService,
    users as unknown as UsersService,
    jwt,
    notifications as unknown as NotificationsService,
    activity as unknown as SessionActivityService,
  );
  return { svc, prisma, activity, dbUser, users, notifications };
}

function claims(token: string): Record<string, unknown> {
  return jwt.decode(token) as Record<string, unknown>;
}

describe('AuthService — sesiones con sid (Fase 3a)', () => {
  it('login: ambos tokens llevan el sid de la sesión creada; el access lleva dt', async () => {
    const { svc, prisma } = await setup();
    const res = await svc.login('admin', PASSWORD, DeviceType.web);
    const created = prisma.session.create.mock.calls[0][0].data;
    expect(claims(res.access_token)).toMatchObject({
      sub: 'u1',
      sid: created.id,
      dt: 'web',
    });
    expect(claims(res.refresh_token)).toMatchObject({ sub: 'u1', sid: created.id });
  });

  it('refresh con sid: búsqueda directa por id', async () => {
    const { svc, prisma, dbUser } = await setup();
    const refresh = await jwt.signAsync({ sub: 'u1', sid: 's9' }, { expiresIn: '7d' });
    prisma.session.findUnique.mockResolvedValue({
      id: 's9',
      userId: 'u1',
      tokenHash: await hashToken(refresh),
      deviceType: 'web',
      expiresAt: new Date(Date.now() + 60_000),
      user: dbUser,
    });
    const res = await svc.refresh(refresh);
    expect(prisma.session.findMany).not.toHaveBeenCalled();
    expect(claims(res.access_token)).toMatchObject({ sid: 's9', dt: 'web' });
  });

  it('refresh legado SIN sid (APK ya instalado): sigue funcionando y emite sid', async () => {
    const { svc, prisma, dbUser } = await setup();
    const legacy = await jwt.signAsync({ sub: 'u1' }, { expiresIn: '7d' });
    prisma.session.findMany.mockResolvedValue([
      {
        id: 'sOld',
        userId: 'u1',
        tokenHash: await hashToken(legacy),
        deviceType: 'mobile',
        expiresAt: new Date(Date.now() + 60_000),
        user: dbUser,
      },
    ]);
    const res = await svc.refresh(legacy);
    expect(claims(res.access_token)).toMatchObject({ sid: 'sOld', dt: 'mobile' });
  });

  it('refresh con sid de otra sesión / hash distinto → 401', async () => {
    const { svc, prisma, dbUser } = await setup();
    const refresh = await jwt.signAsync({ sub: 'u1', sid: 's9' }, { expiresIn: '7d' });
    prisma.session.findUnique.mockResolvedValue({
      id: 's9',
      userId: 'u1',
      tokenHash: await hashToken('otro-token'),
      deviceType: 'web',
      expiresAt: new Date(Date.now() + 60_000),
      user: dbUser,
    });
    await expect(svc.refresh(refresh)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('logout con sid borra SOLO esa sesión; sin sid (legado) borra todas', async () => {
    const { svc, prisma } = await setup();
    await svc.logout('u1', 's1');
    expect(prisma.session.deleteMany).toHaveBeenLastCalledWith({
      where: { id: 's1', userId: 'u1' },
    });
    await svc.logout('u1', null);
    expect(prisma.session.deleteMany).toHaveBeenLastCalledWith({ where: { userId: 'u1' } });
  });
});

describe('AuthService.login — backoff por cuenta ante fallos (Fase 13-2, N-1)', () => {
  it('contraseña incorrecta: cuenta el fallo (failed_login_count + failed_login_at) y sigue dando 401', async () => {
    const { svc, prisma } = await setup();
    await expect(svc.login('admin', 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { failedLoginCount: 1, failedLoginAt: expect.any(Date) },
    });
  });

  it('login correcto tras fallos previos: resetea el contador a 0', async () => {
    const { svc, prisma, dbUser } = await setup();
    // Último fallo hace tiempo: la espera exigida por el backoff (8 s para 3 fallos) ya pasó.
    Object.assign(dbUser, { failedLoginCount: 3, failedLoginAt: new Date(Date.now() - 60_000) });
    await svc.login('admin', PASSWORD, DeviceType.web);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { failedLoginCount: 0, failedLoginAt: null },
    });
  });

  it('login correcto SIN fallos previos: no toca failed_login_count (nada que resetear)', async () => {
    const { svc, prisma } = await setup();
    await svc.login('admin', PASSWORD, DeviceType.web);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('al 5.º fallo consecutivo: avisa UNA vez (login_attempts_warning); no antes ni después', async () => {
    const { svc, prisma, dbUser, notifications } = await setup();
    for (let count = 0; count < 4; count += 1) {
      Object.assign(dbUser, { failedLoginCount: count, failedLoginAt: count > 0 ? new Date(0) : null });
      await expect(svc.login('admin', 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(notifications.send).not.toHaveBeenCalled();
    Object.assign(dbUser, { failedLoginCount: 4, failedLoginAt: new Date(0) });
    await expect(svc.login('admin', 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(notifications.send).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', type: 'login_attempts_warning' }),
    );
    // Un 6.º fallo no vuelve a avisar (solo se avisa al llegar al umbral, no en cada fallo posterior).
    Object.assign(dbUser, { failedLoginCount: 5, failedLoginAt: new Date(0) });
    await expect(svc.login('admin', 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      data: { failedLoginCount: 6, failedLoginAt: expect.any(Date) },
    });
  });

  it('dentro de la espera del backoff: 429 sin tocar failed_login_count (ni gastar bcrypt)', async () => {
    const { svc, prisma, dbUser } = await setup();
    // 1 fallo previo hace un momento: la espera exigida (2 s) todavía no pasó.
    Object.assign(dbUser, { failedLoginCount: 1, failedLoginAt: new Date() });
    await expect(svc.login('admin', PASSWORD, DeviceType.web)).rejects.toMatchObject({ status: 429 });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it('pasada la espera del backoff: un login correcto ya funciona con normalidad', async () => {
    const { svc, dbUser } = await setup();
    // 1 fallo previo hace 10 s: la espera exigida (2 s) ya pasó.
    Object.assign(dbUser, { failedLoginCount: 1, failedLoginAt: new Date(Date.now() - 10_000) });
    await expect(svc.login('admin', PASSWORD, DeviceType.web)).resolves.toBeDefined();
  });
});

describe('AuthService.reauth — confirmación de contraseña (Fase 3a)', () => {
  it('contraseña correcta: limpia el flag de la sesión actual', async () => {
    const { svc, activity } = await setup();
    await expect(svc.reauth('u1', 's1', PASSWORD)).resolves.toEqual({
      reauthenticated: true,
    });
    expect(activity.clearReauth).toHaveBeenCalledWith('s1', 'u1');
  });

  it('contraseña incorrecta: 401 con code INVALID_PASSWORD y NO limpia el flag', async () => {
    const { svc, activity } = await setup();
    const err = await svc.reauth('u1', 's1', 'mala').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toMatchObject({
      statusCode: 401,
      code: 'INVALID_PASSWORD',
    });
    expect(activity.clearReauth).not.toHaveBeenCalled();
  });

  it('sesión sin sid (móvil legado): verifica la contraseña y no toca sesiones', async () => {
    const { svc, activity } = await setup();
    await expect(svc.reauth('u1', null, PASSWORD)).resolves.toEqual({
      reauthenticated: true,
    });
    expect(activity.clearReauth).not.toHaveBeenCalled();
  });
});
