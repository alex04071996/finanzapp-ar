import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { BACKGROUND_HEADER, SKIP_REAUTH_KEY } from '../auth.constants';
import { SessionActivityService } from '../session/session-activity.service';
import type { AuthUser } from '../strategies/jwt.strategy';

// Guard reutilizable por todos los módulos (credit, debit, etc.). Lee el token
// de Authorization: Bearer <token> vía JwtStrategy.
//
// Fase 3a: es también el punto GLOBAL de la confirmación de contraseña tras
// inactividad. Toda ruta autenticada pasa por aquí (un APP_GUARD global
// correría ANTES de que exista req.user). Tras autenticar, SessionActivityService
// registra la actividad de la sesión web y bloquea las mutaciones con 403
// REAUTH_REQUIRED cuando corresponde. Exentas: rutas con @SkipReauth().
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly activity: SessionActivityService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const authenticated = (await super.canActivate(context)) as boolean;
    if (!authenticated) return false;

    const req = context.switchToHttp().getRequest<Request>();
    const skipReauth =
      this.reflector.getAllAndOverride<boolean>(SKIP_REAUTH_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;

    await this.activity.enforce(req.user as AuthUser, {
      method: req.method,
      background: req.headers[BACKGROUND_HEADER] === '1',
      skipReauth,
    });
    return true;
  }
}
