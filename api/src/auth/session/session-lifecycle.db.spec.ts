import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../../users/users.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { AuthService } from '../auth.service';
import { MOBILE_INACTIVITY_MS, REFRESH_TTL_DAYS, ROTATION_GRACE_MS } from '../auth.constants';
import { SessionActivityService } from './session-activity.service';
import { cleanupExpiredSessions, cleanupInactiveMobileSessions } from './session-cleanup';

// ─────────────────────────────────────────────────────────────────────────
// Fase 4 — ciclo de vida de las sesiones, contra la BD de DESARROLLO con un
// usuario desechable `zz_sess_*` (se borra al final):
//  - login con el mismo device_id REEMPLAZA la sesión; sin device_id crea otra;
//  - refresh con rotate: token nuevo, vigencia renovada (móvil 30 d, web 7 d),
//    el anterior vale ROTATION_GRACE_MS y después da 401;
//  - refresh sin rotate (APK 1.2.2): no toca la sesión;
//  - limpieza de vencidas: solo las vencidas.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_sess_';
const DAY = 24 * 60 * 60 * 1000;

(RUN ? describe : describe.skip)('sesiones: dispositivo, rotación y limpieza (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const jwt = new JwtService({ secret: `test-${randomUUID()}` });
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

  const sessions = () => prisma.session.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });

  it('login con el mismo device_id reemplaza la sesión; sin device_id crea otra', async () => {
    const device = randomUUID();
    await auth.login(username, password, 'mobile', device);
    await auth.login(username, password, 'mobile', device);
    let rows = await sessions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.deviceId).toBe(device);
    // Vigencia móvil 30 días.
    expect(Math.round((rows[0]!.expiresAt.getTime() - Date.now()) / DAY)).toBe(REFRESH_TTL_DAYS.mobile);

    await auth.login(username, password, 'mobile'); // cliente viejo, sin device_id
    rows = await sessions();
    expect(rows).toHaveLength(2);

    // Otro dispositivo (web) no toca la sesión del móvil.
    await auth.login(username, password, 'web', randomUUID());
    expect(await sessions()).toHaveLength(3);
    const web = (await sessions()).find((s) => s.deviceType === 'web')!;
    expect(Math.round((web.expiresAt.getTime() - Date.now()) / DAY)).toBe(REFRESH_TTL_DAYS.web);
    await prisma.session.deleteMany({ where: { userId } });
  });

  it('la renovación rota el token y extiende la vigencia; el anterior vale 2 min y luego 401', async () => {
    const login = await auth.login(username, password, 'mobile', randomUUID());
    // Simula una sesión a punto de vencer: la renovación la extiende desde ahora.
    const [s0] = await sessions();
    await prisma.session.update({ where: { id: s0!.id }, data: { expiresAt: new Date(Date.now() + 60_000) } });

    const r1 = await auth.refresh(login.refresh_token, true);
    expect(r1.refresh_token).toBeDefined();
    expect(r1.refresh_token).not.toBe(login.refresh_token);
    const [s1] = await sessions();
    expect(Math.round((s1!.expiresAt.getTime() - Date.now()) / DAY)).toBe(REFRESH_TTL_DAYS.mobile);
    expect(s1!.rotatedAt).not.toBeNull();

    // El token nuevo funciona (y vuelve a rotar).
    const r2 = await auth.refresh(r1.refresh_token!, true);
    expect(r2.refresh_token).toBeDefined();

    // El anterior (r1) dentro de la gracia: se acepta y rota de nuevo.
    const r3 = await auth.refresh(r1.refresh_token!, true);
    expect(r3.refresh_token).toBeDefined();
    // El original (login) ya no es ni el actual ni el anterior → 401.
    await expect(auth.refresh(login.refresh_token, true)).rejects.toBeInstanceOf(UnauthorizedException);

    // Pasada la gracia, reusar el anterior es indicio de robo (N-2): revoca TODA
    // la sesión, no solo ese token — el actual (r3) también deja de servir.
    const [s3] = await sessions();
    await prisma.session.update({ where: { id: s3!.id }, data: { rotatedAt: new Date(Date.now() - ROTATION_GRACE_MS - 1000) } });
    await expect(auth.refresh(r2.refresh_token!, true)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await sessions()).toHaveLength(0);
    await expect(auth.refresh(r3.refresh_token!, true)).rejects.toBeInstanceOf(UnauthorizedException);
    await prisma.session.deleteMany({ where: { userId } });
  });

  it('N-2 — reusar el token anterior fuera de la gracia revoca la sesión y avisa UNA vez (BD de dev)', async () => {
    await prisma.scheduledNotification.deleteMany({ where: { userId } });
    const login = await auth.login(username, password, 'mobile', randomUUID());
    const r1 = await auth.refresh(login.refresh_token, true); // rota: login.refresh_token queda como "anterior"
    const [s] = await sessions();
    await prisma.session.update({ where: { id: s!.id }, data: { rotatedAt: new Date(Date.now() - ROTATION_GRACE_MS - 1000) } });

    await expect(auth.refresh(login.refresh_token, true)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(await sessions()).toHaveLength(0); // sesión completa revocada, no solo el token reusado
    // El token ACTUAL (recién rotado) también queda sin servir: la sesión ya no existe.
    await expect(auth.refresh(r1.refresh_token!, true)).rejects.toBeInstanceOf(UnauthorizedException);

    const alerts = await prisma.scheduledNotification.findMany({ where: { userId, type: 'session_compromised' } });
    expect(alerts).toHaveLength(1); // una sola alerta, no una por cada intento posterior
    expect(alerts[0]!.referenceId).toBe(s!.id);
    expect(alerts[0]!.referenceType).toBe('session');
  });

  it('sin rotate (APK 1.2.2): no devuelve token nuevo ni toca la sesión', async () => {
    const login = await auth.login(username, password, 'mobile');
    const [before] = await sessions();
    const r = await auth.refresh(login.refresh_token);
    expect(r.refresh_token).toBeUndefined();
    const [after] = await sessions();
    expect(after!.tokenHash).toBe(before!.tokenHash);
    expect(after!.expiresAt.getTime()).toBe(before!.expiresAt.getTime());
    // Y el mismo token sigue sirviendo.
    expect((await auth.refresh(login.refresh_token)).access_token).toBeDefined();
    await prisma.session.deleteMany({ where: { userId } });
  });

  it('limpieza: borra solo las vencidas (y el login borra las vencidas del usuario)', async () => {
    await auth.login(username, password, 'mobile', randomUUID());
    await auth.login(username, password, 'web', randomUUID());
    const [a] = await sessions();
    await prisma.session.update({ where: { id: a!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const n = await cleanupExpiredSessions(prisma);
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await sessions()).map((s) => s.id)).not.toContain(a!.id);
    expect(await sessions()).toHaveLength(1);

    const [b] = await sessions();
    await prisma.session.update({ where: { id: b!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await auth.login(username, password, 'mobile', randomUUID());
    const rows = await sessions();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(b!.id);
  });

  it('M-1 — nuevo device_id avisa UNA vez; repetir el mismo no vuelve a avisar; sin device_id nunca avisa', async () => {
    // El test anterior hace login con device_id nuevos (todos "nuevo dispositivo" para
    // él) sin esperar su fire-and-forget: deja esa escritura en vuelo. Sin esta pausa,
    // la limpieza de abajo puede correr ANTES de que aterrice y filtra una alerta ajena.
    await new Promise((r) => setTimeout(r, 100));
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.scheduledNotification.deleteMany({ where: { userId } });

    const device = randomUUID();
    await auth.login(username, password, 'mobile', device); // 1er login de ESTE device_id: nuevo
    await new Promise((r) => setTimeout(r, 20)); // deja correr el fire-and-forget
    const [firstLoginSession] = await sessions();
    // El 2do login del MISMO device_id reemplaza esa sesión (ver test de arriba):
    // la alerta del 1er login sigue apuntando a un id que ya no existe en `sessions()`.
    await auth.login(username, password, 'mobile', device); // mismo device_id: NO es nuevo
    await new Promise((r) => setTimeout(r, 20));
    await auth.login(username, password, 'mobile'); // sin device_id: no se puede evaluar, nunca avisa
    await new Promise((r) => setTimeout(r, 20));

    const alerts = await prisma.scheduledNotification.findMany({ where: { userId, type: 'new_device_login' } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.referenceId).toBe(firstLoginSession!.id);
    expect(alerts[0]!.referenceType).toBe('session');

    await prisma.session.deleteMany({ where: { userId } });
  });

  it('M-1/L-5 — listSessions marca la sesión actual; revokeSession borra SOLO esa, nunca las demás', async () => {
    await prisma.session.deleteMany({ where: { userId } });
    const a = await auth.login(username, password, 'mobile', randomUUID());
    await auth.login(username, password, 'web', randomUUID());
    const [rowA, rowB] = await sessions();

    const listedFromA = await auth.listSessions(userId, rowA!.id);
    expect(listedFromA).toHaveLength(2);
    expect(listedFromA.find((s) => s.id === rowA!.id)?.current).toBe(true);
    expect(listedFromA.find((s) => s.id === rowB!.id)?.current).toBe(false);
    // Nunca expone los hashes de token.
    expect(listedFromA[0]).not.toHaveProperty('token_hash');

    await auth.revokeSession(userId, rowB!.id);
    expect((await sessions()).map((s) => s.id)).toEqual([rowA!.id]); // solo B se borró
    // El refresh de A sigue sirviendo: su sesión no se tocó.
    expect((await auth.refresh(a.refresh_token)).access_token).toBeDefined();

    await prisma.session.deleteMany({ where: { userId } });
  });

  it('M-1/L-5 — limpieza de inactividad móvil: solo borra MÓVIL con 14+ días sin actividad', async () => {
    await prisma.session.deleteMany({ where: { userId } });
    await auth.login(username, password, 'mobile', randomUUID());
    await auth.login(username, password, 'mobile', randomUUID());
    await auth.login(username, password, 'web', randomUUID());
    const [staleM, freshM, staleW] = await sessions();
    const longAgo = new Date(Date.now() - MOBILE_INACTIVITY_MS - 1000);
    await prisma.session.update({ where: { id: staleM!.id }, data: { lastActivityAt: longAgo } });
    // La web, aunque esté igual de "inactiva", no es el objetivo de esta limpieza.
    await prisma.session.update({ where: { id: staleW!.id }, data: { lastActivityAt: longAgo } });

    const n = await cleanupInactiveMobileSessions(prisma);
    expect(n).toBe(1);
    const remaining = (await sessions()).map((s) => s.id);
    expect(remaining).not.toContain(staleM!.id);
    expect(remaining).toContain(freshM!.id);
    expect(remaining).toContain(staleW!.id); // la web no se tocó aquí

    await prisma.session.deleteMany({ where: { userId } });
  });
});
