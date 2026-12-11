import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { passwordPolicyError } from '../common/password-policy';
import { DeviceType, NotificationType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { compareToken, hashToken } from '../common/token-hash';
import { isoStr } from '../common/serialize';
import { backoffReady, tooManyAttempts } from '../common/backoff';
import type {
  LoginResponse,
  ReauthResponse,
  RefreshResponse,
  SessionSummary,
} from '@finanzapp/contracts';
import {
  ACCESS_TTL,
  ACCESS_TTL_SECONDS,
  INVALID_PASSWORD,
  LOGIN_FAILURE_ALERT_THRESHOLD,
  refreshTtl,
  ROTATION_GRACE_MS,
} from './auth.constants';
import { SessionActivityService } from './session/session-activity.service';
import { SECURITY_QUESTIONS } from './security-questions.constants';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SetSecurityQuestionsDto } from './dto/security-questions.dto';
import { RegisterDto } from './dto/register.dto';
import {
  RecoveryFindDto,
  RecoveryResetDto,
  RecoveryVerifyDto,
} from './dto/recovery.dto';

// Hash determinista para tokens de recuperación: se necesita búsqueda por
// igualdad (where recoveryTokenHash = sha256(token)), por eso SHA-256 plano y
// NO la convención SHA-256→bcrypt de las sesiones. El token es randomUUID de
// alta entropía y vida corta (15 min).
const RECOVERY_TTL_MS = 15 * 60 * 1000;
const USERNAME_RE = /^[A-Za-z0-9-]{3,50}$/;
function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const BCRYPT_COST = 12;
const NOTIFY_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 días

// Claims del refresh token. sid desde Fase 3a (los anteriores solo traen sub).
interface RefreshPayload {
  sub: string;
  sid?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    @Inject(forwardRef(() => NotificationsService))
    private readonly notifications: NotificationsService,
    private readonly sessionActivity: SessionActivityService,
  ) {}

  // Access token con sid (sesión) y dt (tipo de dispositivo) — Fase 3a.
  private signAccess(
    user: { id: string; username: string },
    sessionId: string,
    deviceType: DeviceType,
  ): Promise<string> {
    return this.jwt.signAsync(
      { sub: user.id, username: user.username, sid: sessionId, dt: deviceType },
      { expiresIn: ACCESS_TTL },
    );
  }

  async login(
    username: string,
    password: string,
    deviceType: DeviceType,
    deviceId?: string,
  ): Promise<LoginResponse> {
    // Login unificado (v1.2-A): 'username' puede ser el username o el email.
    const user = await this.users.findByUsernameOrEmail(username);
    if (!user) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    // Fase 13-2 (N-1): retraso progresivo por CUENTA, independiente del límite por IP
    // (ThrottlerGuard de /auth/login): una fuerza bruta distribuida en varias IPs contra
    // esta cuenta sí lo nota. Se revisa ANTES de bcrypt.compare (no gasta cómputo ni
    // reinicia el reloj del backoff en un intento que de todos modos se va a rechazar) y
    // rechaza TAMBIÉN una contraseña correcta durante la espera: si no, un atacante podría
    // usar "¿me dejó entrar?" como oráculo sin que el backoff lo frene.
    // Fase 13-2 (N-1): retraso progresivo por CUENTA, independiente del límite por IP
    // (ThrottlerGuard de /auth/login): una fuerza bruta distribuida en varias IPs contra
    // esta cuenta sí lo nota. Se revisa ANTES de bcrypt.compare (no gasta cómputo ni
    // reinicia el reloj del backoff en un intento que de todos modos se va a rechazar) y
    // rechaza TAMBIÉN una contraseña correcta durante la espera: si no, un atacante podría
    // usar "¿me dejó entrar?" como oráculo sin que el backoff lo frene.
    if (!backoffReady(user.failedLoginCount, user.failedLoginAt)) {
      throw tooManyAttempts('Demasiados intentos fallidos contra esta cuenta: espera un momento antes de volver a intentar.');
    }

    const passwordOk = await bcrypt.compare(password, user.passwordHash);
    if (!passwordOk) {
      await this.registerFailedLogin(user.id, user.failedLoginCount);
      throw new UnauthorizedException('Credenciales inválidas');
    }

    if (user.failedLoginCount > 0) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, failedLoginAt: null } });
    }

    // Fase 13-2 (M-1): "nuevo dispositivo" solo se puede evaluar con device_id
    // (el único identificador estable); sin él (cliente viejo) no se avisa —
    // no hay con qué distinguirlo de los demás. Se lee ANTES de la tx porque
    // esta misma tx va a borrar la sesión existente de ese device_id, si la hay.
    const isNewDevice = Boolean(deviceId) && !(await this.prisma.session.findFirst({ where: { userId: user.id, deviceId } }));

    // El id de la sesión se genera antes para firmarlo (sid) en ambos tokens:
    // el refresh se resuelve por id (sin recorrer todas las sesiones) y el
    // access identifica la sesión para la confirmación de contraseña (3a).
    const sessionId = randomUUID();
    const ttl = refreshTtl(deviceType);
    const accessToken = await this.signAccess(user, sessionId, deviceType);
    // jti aleatorio: dos tokens firmados en el mismo segundo nunca son iguales.
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sid: sessionId, jti: randomUUID() },
      { expiresIn: ttl.jwt },
    );

    // Convención del proyecto: SHA-256 + bcrypt sobre el token completo.
    const tokenHash = await hashToken(refreshToken);
    const now = new Date();
    await this.prisma.$transaction([
      // Fase 4: higiene — las sesiones vencidas del usuario se borran al entrar…
      this.prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lte: now } } }),
      // …y un login nuevo desde el MISMO dispositivo reemplaza su sesión anterior.
      ...(deviceId ? [this.prisma.session.deleteMany({ where: { userId: user.id, deviceId } })] : []),
      this.prisma.session.create({
        data: {
          id: sessionId,
          userId: user.id,
          tokenHash,
          deviceType,
          deviceId: deviceId ?? null,
          expiresAt: new Date(now.getTime() + ttl.ms),
        },
      }),
    ]);

    // Fire-and-forget: no bloquea la respuesta del login ni propaga errores.
    void this.checkSecurityQuestionsNotification(user.id).catch(() => {});
    if (isNewDevice) {
      void this.notifications.sendNewDeviceLogin(user.id, sessionId, deviceType).catch(() => {});
    }

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TTL_SECONDS,
    };
  }

  // Fase 13-2 (N-1): cuenta el fallo (alimenta el backoff del próximo intento) y, al
  // llegar al umbral, avisa UNA vez (no de nuevo hasta que un login correcto reinicie
  // el contador y vuelva a acumular el umbral).
  private async registerFailedLogin(userId: string, previousCount: number): Promise<void> {
    const failedLoginCount = previousCount + 1;
    await this.prisma.user.update({ where: { id: userId }, data: { failedLoginCount, failedLoginAt: new Date() } });
    if (failedLoginCount === LOGIN_FAILURE_ALERT_THRESHOLD) {
      void this.notifications
        .send({
          userId,
          type: NotificationType.login_attempts_warning,
          title: 'Varios intentos de inicio de sesión fallidos',
          message: `Hubo ${failedLoginCount} intentos fallidos de inicio de sesión contra tu cuenta. Si no fuiste tú, cambia tu contraseña.`,
        })
        .catch(() => {});
    }
  }

  // Fase 4 — rotate=true: renovación DESLIZANTE. Emite un refresh token nuevo
  // (mismo sid) con la vigencia renovada desde ahora; el anterior se acepta
  // ROTATION_GRACE_MS más (si la respuesta se pierde, reintentar con él vuelve a
  // rotar). Sin rotate (APK 1.2.2): como antes, sin tocar la sesión.
  async refresh(refreshToken: string, rotate = false): Promise<RefreshResponse> {
    let payload: RefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshPayload>(refreshToken);
    } catch {
      throw new UnauthorizedException('Refresh token inválido');
    }

    const now = new Date();
    let matched:
      | {
          id: string;
          tokenHash: string;
          deviceType: DeviceType;
          expiresAt: Date;
          user: { id: string; username: string };
        }
      | undefined;
    let viaGrace = false;

    if (payload.sid) {
      // Tokens con sid (Fase 3a): búsqueda directa por id + verificación del hash.
      const session = await this.prisma.session.findUnique({
        where: { id: payload.sid },
        include: { user: true },
      });
      if (session && session.userId === payload.sub) {
        if (await compareToken(refreshToken, session.tokenHash)) {
          matched = session;
        } else if (
          session.previousTokenHash &&
          session.rotatedAt &&
          now.getTime() - session.rotatedAt.getTime() <= ROTATION_GRACE_MS &&
          (await compareToken(refreshToken, session.previousTokenHash))
        ) {
          matched = session;
          viaGrace = true;
        } else if (session.previousTokenHash && (await compareToken(refreshToken, session.previousTokenHash))) {
          // N-2: el token anterior a la rotación se reutiliza FUERA de su ventana de
          // gracia (ya pasó o la sesión rotó de nuevo desde entonces) — indicio de que
          // alguien más lo copió mientras el dueño seguía usando la sesión y rotándola.
          // Se revoca TODA la sesión (nunca se emite un token nuevo) y se avisa una vez.
          const revoked = await this.prisma.session.deleteMany({ where: { id: session.id } });
          if (revoked.count > 0) {
            await this.notifications.send({
              userId: session.userId,
              type: NotificationType.session_compromised,
              title: 'Posible token comprometido',
              message: 'Cerramos una sesión por seguridad: se detectó el uso de una clave de acceso ya reemplazada. Si no fuiste tú, cambia tu contraseña.',
              referenceId: session.id,
              referenceType: 'session',
            });
          }
        }
      }
    } else {
      // Compatibilidad: refresh tokens anteriores sin sid (sesiones móviles ya
      // emitidas). Se conserva la búsqueda original; el access token que se
      // devuelve YA lleva sid, así que nadie pierde la sesión de golpe.
      const sessions = await this.prisma.session.findMany({
        where: { userId: payload.sub },
        include: { user: true },
      });
      for (const session of sessions) {
        if (await compareToken(refreshToken, session.tokenHash)) {
          matched = session;
          break;
        }
      }
    }

    if (!matched || matched.expiresAt <= now) {
      throw new UnauthorizedException('Sesión inválida o expirada');
    }

    const accessToken = await this.signAccess(
      matched.user,
      matched.id,
      matched.deviceType,
    );
    if (!rotate || !payload.sid) {
      if (viaGrace) throw new UnauthorizedException('Sesión inválida o expirada');
      return { access_token: accessToken, expires_in: ACCESS_TTL_SECONDS };
    }

    const ttl = refreshTtl(matched.deviceType);
    const nextToken = await this.jwt.signAsync(
      { sub: matched.user.id, sid: matched.id, jti: randomUUID() },
      { expiresIn: ttl.jwt },
    );
    await this.prisma.session.update({
      where: { id: matched.id },
      data: {
        tokenHash: await hashToken(nextToken),
        previousTokenHash: matched.tokenHash,
        rotatedAt: now,
        expiresAt: new Date(now.getTime() + ttl.ms),
      },
    });
    return { access_token: accessToken, expires_in: ACCESS_TTL_SECONDS, refresh_token: nextToken };
  }

  // Con sid (Fase 3a): cierra SOLO la sesión actual (este dispositivo). Sin sid
  // (access tokens anteriores): comportamiento original, todas las sesiones.
  async logout(userId: string, sessionId: string | null): Promise<void> {
    if (sessionId) {
      await this.prisma.session.deleteMany({ where: { id: sessionId, userId } });
      return;
    }
    await this.prisma.session.deleteMany({ where: { userId } });
  }

  // Fase 13-2 (M-1/L-5): lista de sesiones activas del usuario (Ajustes → web),
  // sin token_hash ni previous_token_hash (nunca salen de la BD).
  async listSessions(userId: string, currentSessionId: string | null): Promise<SessionSummary[]> {
    const rows = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { lastActivityAt: 'desc' },
    });
    return rows.map((s) => ({
      id: s.id,
      device_type: s.deviceType,
      device_id: s.deviceId,
      created_at: isoStr(s.createdAt)!,
      last_activity_at: isoStr(s.lastActivityAt)!,
      expires_at: isoStr(s.expiresAt)!,
      current: s.id === currentSessionId,
    }));
  }

  // Revocación individual (M-1/L-5): solo esa sesión, de ESE usuario — nunca
  // las demás (si no existe o no es suya, no hay nada que informar: 204 igual).
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId, userId } });
  }

  // POST /auth/reauth (Fase 3a): confirma la contraseña y limpia el flag
  // reauth_required de la sesión actual. Contraseña incorrecta → 401 con código
  // propio INVALID_PASSWORD, que el cliente NO trata como token caducado.
  async reauth(
    userId: string,
    sessionId: string | null,
    password: string,
  ): Promise<ReauthResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!ok) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: INVALID_PASSWORD,
        message: 'Contraseña incorrecta',
      });
    }
    if (sessionId) {
      await this.sessionActivity.clearReauth(sessionId, userId);
    }
    return { reauthenticated: true };
  }

  // ──────────────────── v1.1: gestión de cuenta ────────────────────

  // Perfil (GET /me): nunca expone hashes.
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException();
    }
    return {
      id: user.id,
      username: user.username,
      full_name: user.fullName,
      email: user.email,
      created_at: user.createdAt,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    if (
      dto.full_name === undefined &&
      dto.email === undefined &&
      dto.username === undefined
    ) {
      throw new BadRequestException('Debes enviar al menos un campo a actualizar');
    }

    // Unicidad (excluyendo al propio usuario).
    if (dto.email !== undefined) {
      const taken = await this.prisma.user.findFirst({
        where: { email: dto.email, NOT: { id: userId } },
      });
      if (taken) {
        throw new ConflictException('El correo ya está en uso');
      }
    }
    if (dto.username !== undefined) {
      const taken = await this.prisma.user.findFirst({
        where: { username: dto.username, NOT: { id: userId } },
      });
      if (taken) {
        throw new ConflictException('El nombre de usuario ya está en uso');
      }
    }

    const data: {
      fullName?: string;
      email?: string;
      username?: string;
    } = {};
    if (dto.full_name !== undefined) data.fullName = dto.full_name;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.username !== undefined) data.username = dto.username;

    // Cambiar username o email invalida las sesiones (el access token lleva el
    // username y JwtStrategy lo resuelve; el refresh depende de las sessions).
    const invalidate = dto.username !== undefined || dto.email !== undefined;

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: userId }, data });
        if (invalidate) {
          await tx.session.deleteMany({ where: { userId } });
        }
      });
    } catch (e) {
      // Carrera con la verificación de unicidad → P2002.
      if (
        e &&
        typeof e === 'object' &&
        (e as { code?: string }).code === 'P2002'
      ) {
        throw new ConflictException('El correo o nombre de usuario ya está en uso');
      }
      throw e;
    }

    return { updated: true, sessions_invalidated: invalidate };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException();
    }

    // password_is_default (primer uso): se omite la verificación de la
    // contraseña actual — el usuario ya autenticó por JWT. En caso normal, la
    // contraseña actual es obligatoria y debe coincidir.
    if (!user.passwordIsDefault) {
      if (!dto.current_password) {
        throw new UnauthorizedException('Contraseña actual incorrecta');
      }
      if (dto.new_password === dto.current_password) {
        throw new BadRequestException(
          'La nueva contraseña debe ser distinta a la actual',
        );
      }
      const ok = await bcrypt.compare(
        dto.current_password,
        user.passwordHash,
      );
      if (!ok) {
        throw new UnauthorizedException('Contraseña actual incorrecta');
      }
    }

    const weakNew = passwordPolicyError(dto.new_password, user.username); // Fase 13-1
    if (weakNew) throw new BadRequestException(weakNew);
    const passwordHash = await bcrypt.hash(dto.new_password, BCRYPT_COST);
    await this.prisma.$transaction(async (tx) => {
      // passwordIsDefault:false garantiza que tras cambiarla en cualquier
      // cliente, el móvil ya no muestre la pantalla bloqueante de primer uso.
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, passwordIsDefault: false },
      });
      await tx.session.deleteMany({ where: { userId } });
    });
    return { updated: true, sessions_invalidated: true };
  }

  // ──────────────────── v1.1: preguntas de seguridad ────────────────────

  async getSecurityQuestions(userId: string) {
    const rows = await this.prisma.securityQuestion.findMany({
      where: { userId },
      orderBy: { questionIndex: 'asc' },
    });
    return rows.map((r) => ({
      question_index: r.questionIndex,
      question_text: SECURITY_QUESTIONS[r.questionIndex],
    }));
  }

  async getSecurityQuestionsStatus(userId: string) {
    const count = await this.prisma.securityQuestion.count({ where: { userId } });
    return { configured: count === 3 };
  }

  async setSecurityQuestions(userId: string, dto: SetSecurityQuestionsDto) {
    const indices = dto.questions.map((q) => q.question_index);
    if (new Set(indices).size !== indices.length) {
      throw new BadRequestException(
        'Las preguntas deben tener índices distintos',
      );
    }

    const prepared = await Promise.all(
      dto.questions.map(async (q) => ({
        userId,
        questionIndex: q.question_index,
        // Normalizamos la respuesta antes de hashear (case/espacios).
        answerHash: await bcrypt.hash(
          q.answer.toLowerCase().trim(),
          BCRYPT_COST,
        ),
      })),
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.securityQuestion.deleteMany({ where: { userId } });
      await tx.securityQuestion.createMany({ data: prepared });
    });

    return { configured: true };
  }

  // Notificación fire-and-forget tras login: si el usuario no tiene preguntas
  // configuradas y no se le avisó en los últimos 30 días, enviar el aviso.
  private async checkSecurityQuestionsNotification(userId: string): Promise<void> {
    const count = await this.prisma.securityQuestion.count({ where: { userId } });
    if (count > 0) return;

    const since = new Date(Date.now() - NOTIFY_COOLDOWN_MS);
    const recent = await this.prisma.notificationKey.findFirst({ // Fase 12-1: registro de enviadas
      where: {
        userId,
        type: NotificationType.security_setup_required,
        lastSentAt: { gt: since },
      },
    });
    if (recent) return;

    await this.notifications.send({
      userId,
      type: NotificationType.security_setup_required,
      title: 'Configura tu recuperación de cuenta',
      message:
        'Tu cuenta no tiene preguntas de seguridad. Configúralas para poder recuperar tu contraseña si la olvidas.',
      referenceId: userId,
      referenceType: 'user',
    });
  }

  // ──────────────────── v1.1-B: registro por invitación ────────────────────

  async register(dto: RegisterDto) {
    // Validaciones en orden (primer error gana), con mensajes específicos.
    const username = dto.username.trim();
    if (!USERNAME_RE.test(username)) {
      throw new BadRequestException(
        'El nombre de usuario debe tener 3-50 caracteres (letras, números o guiones)',
      );
    }
    const weak = passwordPolicyError(dto.password, username); // Fase 13-1
    if (weak) throw new BadRequestException(weak);
    if (dto.confirm_password !== dto.password) {
      throw new BadRequestException('Las contraseñas no coinciden');
    }
    const code = dto.invitation_code.trim();
    if (!code) {
      throw new BadRequestException('El código de invitación es obligatorio');
    }
    const sq = dto.security_questions;
    if (sq.length !== 3) {
      throw new BadRequestException(
        'Debes responder exactamente 3 preguntas de seguridad',
      );
    }
    const indices = sq.map((q) => q.question_index);
    if (indices.some((i) => i < 0 || i > 9)) {
      throw new BadRequestException('Índice de pregunta fuera de rango (0-9)');
    }
    if (new Set(indices).size !== indices.length) {
      throw new BadRequestException(
        'Las preguntas deben tener índices distintos',
      );
    }

    const email = dto.email?.trim() || null;
    const fullName = dto.full_name?.trim() || null;

    // Hashear ANTES de la transacción para no sostenerla durante bcrypt.
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    const preparedQuestions = await Promise.all(
      sq.map(async (q) => ({
        questionIndex: q.question_index,
        answerHash: await bcrypt.hash(q.answer.toLowerCase().trim(), BCRYPT_COST),
      })),
    );

    await this.prisma.$transaction(async (tx) => {
      const invite = await tx.invitationCode.findUnique({ where: { code } });
      if (!invite) {
        throw new BadRequestException('Código de invitación inválido');
      }
      if (invite.usedAt) {
        throw new BadRequestException('Este código ya fue utilizado');
      }

      const usernameTaken = await tx.user.findUnique({ where: { username } });
      if (usernameTaken) {
        throw new ConflictException('El nombre de usuario ya está en uso');
      }
      if (email) {
        const emailTaken = await tx.user.findUnique({ where: { email } });
        if (emailTaken) {
          throw new ConflictException('El correo electrónico ya está registrado');
        }
      }

      const user = await tx.user.create({
        data: { username, passwordHash, fullName, email },
      });
      await tx.securityQuestion.createMany({
        data: preparedQuestions.map((q) => ({ ...q, userId: user.id })),
      });
      await tx.invitationCode.update({
        where: { id: invite.id },
        data: { usedAt: new Date(), usedBy: user.id },
      });
    });

    return { message: 'Cuenta creada correctamente.' };
  }

  // ──────────────────── v1.1-B: recuperación de contraseña ────────────────────

  async recoveryFind(dto: RecoveryFindDto) {
    const identifier = dto.identifier.trim();
    // Mensaje genérico para no enumerar usuarios existentes.
    const generic = new NotFoundException(
      'No se encontró una cuenta con ese usuario o correo, o la cuenta no tiene preguntas de seguridad configuradas.',
    );

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: identifier },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: {
        securityQuestions: { orderBy: { questionIndex: 'asc' } },
      },
    });
    if (!user || user.securityQuestions.length < 3) {
      throw generic;
    }

    const recoveryToken = randomUUID();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        recoveryTokenHash: sha256(recoveryToken),
        recoveryExpiresAt: new Date(Date.now() + RECOVERY_TTL_MS),
      },
    });

    return {
      recovery_token: recoveryToken,
      questions: user.securityQuestions.map((q) => ({
        question_index: q.questionIndex,
        question_text: SECURITY_QUESTIONS[q.questionIndex],
      })),
    };
  }

  async recoveryVerify(dto: RecoveryVerifyDto) {
    const user = await this.prisma.user.findFirst({
      where: {
        recoveryTokenHash: sha256(dto.recovery_token),
        recoveryExpiresAt: { gt: new Date() },
      },
      include: {
        securityQuestions: { orderBy: { questionIndex: 'asc' } },
      },
    });
    if (!user) {
      throw new BadRequestException('Token de recuperación inválido o expirado');
    }

    const wrong = new BadRequestException(
      'Respuesta incorrecta. Verifica tus respuestas.',
    );
    if (user.securityQuestions.length !== 3 || dto.answers.length !== 3) {
      throw wrong;
    }
    for (let i = 0; i < 3; i++) {
      const ok = await bcrypt.compare(
        dto.answers[i].toLowerCase().trim(),
        user.securityQuestions[i].answerHash,
      );
      if (!ok) {
        // No se limpia el token: el usuario puede reintentar mientras no expire.
        throw wrong;
      }
    }

    const resetToken = randomUUID();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        recoveryTokenHash: sha256(resetToken),
        recoveryExpiresAt: new Date(Date.now() + RECOVERY_TTL_MS),
      },
    });
    return { reset_token: resetToken };
  }

  async recoveryReset(dto: RecoveryResetDto) {
    const user = await this.prisma.user.findFirst({
      where: {
        recoveryTokenHash: sha256(dto.reset_token),
        recoveryExpiresAt: { gt: new Date() },
      },
    });
    if (!user) {
      throw new BadRequestException(
        'Token inválido o expirado. Inicia el proceso nuevamente.',
      );
    }
    const weakReset = passwordPolicyError(dto.new_password, user.username); // Fase 13-1
    if (weakReset) throw new BadRequestException(weakReset);

    const passwordHash = await bcrypt.hash(dto.new_password, BCRYPT_COST);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          recoveryTokenHash: null,
          recoveryExpiresAt: null,
        },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
    });

    return { message: 'Contraseña actualizada. Inicia sesión.' };
  }
}
