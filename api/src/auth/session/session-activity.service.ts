import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../strategies/jwt.strategy';
import {
  ACTIVITY_WRITE_WINDOW_MS,
  MUTATING_METHODS,
  REAUTH_REQUIRED,
} from '../auth.constants';

export interface RequestActivity {
  method: string;
  // X-Background: 1 → petición automática, no cuenta como actividad.
  background: boolean;
  // Ruta marcada con @SkipReauth() (logout, reauth).
  skipReauth: boolean;
}

// Ventana de escritura de last_activity_at. Como máximo una escritura por
// minuto; con timeouts muy cortos (1 min en pruebas de dev) se reduce a la
// mitad del timeout para que el retraso de la escritura no produzca falsos
// positivos (usuario activo marcado como inactivo).
export function activityWriteWindowMs(timeoutMinutes: number): number {
  if (timeoutMinutes <= 0) return ACTIVITY_WRITE_WINDOW_MS;
  return Math.min(ACTIVITY_WRITE_WINDOW_MS, (timeoutMinutes * 60_000) / 2);
}

// Confirmación de contraseña tras inactividad (Fase 3a). Solo sesiones WEB con
// sid; las móviles (y los tokens anteriores sin sid) quedan exentas — la
// biometría llega en la Fase 5.
@Injectable()
export class SessionActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async enforce(user: AuthUser, req: RequestActivity): Promise<void> {
    if (!user.sessionId) return;

    if (user.deviceType !== 'web') {
      // Fase 13-2 (M-1/L-5): solo registra actividad, para la expiración móvil
      // por inactividad (14 días, ver session-cleanup.ts) — SIN el bloqueo de
      // reauth (sigue siendo solo-web) y sin validar aquí si la sesión sigue
      // viva: updateMany no truena si ya no existe, así que esto no agrega
      // ninguna revocación nueva (eso lo decide únicamente el job de limpieza).
      if (!req.background) {
        await this.prisma.session.updateMany({
          where: { id: user.sessionId, lastActivityAt: { lt: new Date(Date.now() - ACTIVITY_WRITE_WINDOW_MS) } },
          data: { lastActivityAt: new Date() },
        });
      }
      return;
    }

    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { id: user.sessionId },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        lastActivityAt: true,
        reauthRequired: true,
        user: { select: { reauthTimeoutMinutes: true } },
      },
    });
    // La sesión web se valida en cada petición: un logout la revoca al instante.
    if (!session || session.userId !== user.id || session.expiresAt <= now) {
      throw new UnauthorizedException('Sesión inválida o expirada');
    }

    const timeoutMinutes = session.user.reauthTimeoutMinutes;
    const enabled = timeoutMinutes > 0;
    const idleMs = now.getTime() - session.lastActivityAt.getTime();
    let reauthRequired = session.reauthRequired;

    // 1) Inactividad (con el last_activity_at ANTERIOR a esta petición).
    if (enabled && !reauthRequired && idleMs > timeoutMinutes * 60_000) {
      reauthRequired = true;
      await this.prisma.session.update({
        where: { id: session.id },
        data: { reauthRequired: true },
      });
    }

    // 2) Actividad: las peticiones de fondo no cuentan. updateMany condicional
    //    → como máximo una escritura por ventana, sin lectura extra y atómico
    //    frente a peticiones concurrentes.
    if (!req.background) {
      const windowMs = activityWriteWindowMs(timeoutMinutes);
      if (idleMs >= windowMs) {
        await this.prisma.session.updateMany({
          where: {
            id: session.id,
            lastActivityAt: { lt: new Date(now.getTime() - windowMs) },
          },
          data: { lastActivityAt: now },
        });
      }
    }

    // 3) Bloqueo: leer/navegar se permite; mutar exige confirmar la contraseña.
    if (
      enabled &&
      reauthRequired &&
      !req.skipReauth &&
      MUTATING_METHODS.has(req.method.toUpperCase())
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: REAUTH_REQUIRED,
        message: 'Confirma tu contraseña para continuar',
      });
    }
  }

  // Tras una confirmación correcta: limpia el flag y cuenta como actividad
  // (si no, la siguiente petición volvería a marcar la sesión como inactiva).
  async clearReauth(sessionId: string, userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, userId },
      data: { reauthRequired: false, lastActivityAt: new Date() },
    });
  }
}
