import { HttpException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { DeviceType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthService } from './auth.service';
import { SessionActivityService } from './session/session-activity.service';
import { LOGIN_FAILURE_ALERT_THRESHOLD } from './auth.constants';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (N-1) — retraso progresivo por cuenta ante logins fallidos, contra la BD de
// DESARROLLO con un usuario desechable `zz_login_*` (se borra al final). La aritmética del
// backoff (2^n con tope) ya está cubierta por pruebas unitarias (auth.service.spec.ts); aquí
// se verifica la persistencia real (failed_login_count/failed_login_at) y la alerta.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_login_';

(RUN ? describe : describe.skip)('login: backoff por cuenta ante fallos (BD de dev, Fase 13-2 N-1)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const jwt = new JwtService({ secret: `test-${Date.now()}` });
  const notifications = new NotificationsService(prisma);
  const auth = new AuthService(prisma, new UsersService(prisma), jwt, notifications, new SessionActivityService(prisma));
  let userId = '';
  let username = '';
  const password = 'clave-de-prueba-123'; // gitleaks:allow (ficticia)

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    username = `${PREFIX}${Date.now()}`;
    userId = (await prisma.user.create({ data: { username, passwordHash: await bcrypt.hash(password, 4) } })).id;
  });

  afterAll(async () => {
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const user = () => prisma.user.findUniqueOrThrow({ where: { id: userId } });
  // Hace parecer que el último fallo fue hace mucho, para no depender de esperas reales:
  // la aritmética del backoff en sí ya está cubierta por las pruebas unitarias.
  const backdateLastFailure = () => prisma.user.update({ where: { id: userId }, data: { failedLoginAt: new Date(0) } });
  const reset = () => prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, failedLoginAt: null } });

  beforeEach(async () => {
    await reset();
    await prisma.scheduledNotification.deleteMany({ where: { userId } });
  });

  it('contraseña incorrecta: cuenta el fallo en la BD y sigue dando 401', async () => {
    await expect(auth.login(username, 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    const u = await user();
    expect(u.failedLoginCount).toBe(1);
    expect(u.failedLoginAt).not.toBeNull();
  });

  it('dentro de la espera del backoff: 429 incluso con la contraseña correcta, sin tocar el contador', async () => {
    await expect(auth.login(username, 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    // Sin retroceder failed_login_at: el siguiente intento cae dentro de la espera de 1 fallo (2 s).
    await expect(auth.login(username, password, DeviceType.web)).rejects.toBeInstanceOf(HttpException);
    const u = await user();
    expect(u.failedLoginCount).toBe(1); // no avanzó: el backoff rechazó antes de llegar a bcrypt
  });

  it('pasada la espera: un login correcto resetea el contador a 0', async () => {
    await expect(auth.login(username, 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    await backdateLastFailure();
    await expect(auth.login(username, password, DeviceType.web)).resolves.toBeDefined();
    const u = await user();
    expect(u.failedLoginCount).toBe(0);
    expect(u.failedLoginAt).toBeNull();
    await prisma.session.deleteMany({ where: { userId } });
  });

  it(`al ${LOGIN_FAILURE_ALERT_THRESHOLD}.º fallo consecutivo: avisa UNA sola vez (login_attempts_warning)`, async () => {
    for (let i = 0; i < LOGIN_FAILURE_ALERT_THRESHOLD; i += 1) {
      await expect(auth.login(username, 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
      await backdateLastFailure(); // deja listo el siguiente intento, sin esperar de verdad
    }
    const u = await user();
    expect(u.failedLoginCount).toBe(LOGIN_FAILURE_ALERT_THRESHOLD);
    // Da tiempo al envío fire-and-forget del último fallo antes de leer las alertas.
    await new Promise((r) => setTimeout(r, 50));
    const alerts = await prisma.scheduledNotification.findMany({ where: { userId, type: 'login_attempts_warning' } });
    expect(alerts).toHaveLength(1);

    // Un fallo más (6.º) no vuelve a avisar.
    await expect(auth.login(username, 'incorrecta', DeviceType.web)).rejects.toBeInstanceOf(UnauthorizedException);
    await new Promise((r) => setTimeout(r, 50));
    expect(await prisma.scheduledNotification.findMany({ where: { userId, type: 'login_attempts_warning' } })).toHaveLength(1);
  });
});
