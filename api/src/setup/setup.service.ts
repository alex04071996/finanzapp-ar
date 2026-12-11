import { ConflictException, ForbiddenException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import type { RejectionCode, SetupResponse, SetupStatusResponse } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { validationError } from '../common/rejection';
import { passwordPolicyError } from '../common/password-policy';
import { backoffReady, tooManyAttempts } from '../common/backoff';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — modo instalación. Al arrancar SIN usuarios se genera un token aleatorio (24
// bytes, base64url) que se escribe UNA vez en el log; en memoria solo queda su hash. Crear el
// administrador exige ese token (evita que cualquiera en la red tome la instancia recién
// instalada). Con un usuario en la BD, el modo queda cerrado para siempre (también tras
// reiniciar: no se genera token). Una instancia existente nunca entra en este modo.
// ─────────────────────────────────────────────────────────────────────────
export const USERNAME_RE = /^[A-Za-z0-9-]{3,50}$/; // = el del registro (auth.service)
const BCRYPT_COST = 12;
const SETUP_LOCK = 1_302_013; // pg_advisory_xact_lock: una instalación a la vez

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const rejection = (status: 403 | 409, code: RejectionCode, message: string) =>
  status === 403
    ? new ForbiddenException({ statusCode: 403, code, message, error: 'Forbidden' })
    : new ConflictException({ statusCode: 409, code, message, error: 'Conflict' });

@Injectable()
export class SetupService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Instalación');
  private tokenHash: Buffer | null = null;
  // Fase 13-2 (N-1): mismo patrón de retraso progresivo que el login — el token (24 bytes
  // aleatorios) ya es inadivinable, pero el límite por IP tampoco frena una fuerza bruta
  // distribuida en varias IPs. En memoria, como `tokenHash`: un reinicio ya genera un token
  // nuevo (la instalación empieza de cero), así que reiniciar también el contador es coherente.
  private failedAttempts = 0;
  private lastFailedAt: Date | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.openIfEmpty();
  }

  /** Sin usuarios → genera el token y lo escribe una vez en el log. Devuelve el token (pruebas). */
  async openIfEmpty(): Promise<string | null> {
    if ((await this.prisma.user.count()) > 0) {
      this.tokenHash = null;
      return null;
    }
    const token = randomBytes(24).toString('base64url');
    this.tokenHash = sha256(token);
    this.logger.warn(
      `Instancia sin usuarios: MODO INSTALACIÓN. Token para crear el administrador (se muestra una sola vez): ${token}`,
    );
    return token;
  }

  async status(): Promise<SetupStatusResponse> {
    return { required: this.tokenHash !== null && (await this.prisma.user.count()) === 0 };
  }

  async setup(dto: { token?: string; username?: string; password?: string; full_name?: string | null }): Promise<SetupResponse> {
    if (this.tokenHash === null) throw rejection(409, 'SETUP_CLOSED', 'La instalación ya está cerrada: inicia sesión.');
    if (!backoffReady(this.failedAttempts, this.lastFailedAt)) {
      throw tooManyAttempts('Demasiados intentos fallidos: espera un momento antes de volver a intentar.');
    }
    const given = typeof dto.token === 'string' ? sha256(dto.token.trim()) : null;
    if (!given || !timingSafeEqual(given, this.tokenHash)) {
      this.failedAttempts += 1;
      this.lastFailedAt = new Date();
      if (this.failedAttempts === 5) {
        this.logger.warn(`${this.failedAttempts} intentos fallidos seguidos del token de instalación.`);
      }
      throw rejection(403, 'SETUP_TOKEN_INVALID', 'Token de instalación incorrecto (está en el log de la API al arrancar).');
    }
    const username = (dto.username ?? '').trim();
    if (!USERNAME_RE.test(username)) throw validationError('El nombre de usuario debe tener 3-50 caracteres (letras, números o guiones)');
    const weak = passwordPolicyError(dto.password ?? '', username);
    if (weak) throw validationError(weak);
    const passwordHash = await bcrypt.hash(dto.password!, BCRYPT_COST);
    const fullName = dto.full_name?.trim() || null;

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK})`;
      if ((await tx.user.count()) > 0) throw rejection(409, 'SETUP_CLOSED', 'La instalación ya está cerrada: inicia sesión.');
      await tx.user.create({ data: { username, passwordHash, fullName, passwordIsDefault: false } });
    });
    this.tokenHash = null; // cerrado para siempre
    this.logger.log('Administrador creado: modo instalación cerrado.');
    return { username };
  }
}
