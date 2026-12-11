import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';

// Claims del access token. sid/dt existen desde la Fase 3a; los tokens emitidos
// antes no los traen (sesiones móviles, compatibilidad: siguen valiendo hasta
// expirar y el siguiente refresh ya emite sid/dt).
export interface JwtPayload {
  sub: string;
  username: string;
  sid?: string; // id de la fila en `sessions`
  dt?: 'mobile' | 'web'; // tipo de dispositivo de la sesión
}

// Lo que queda en req.user tras validar el access token.
export interface AuthUser {
  id: string;
  username: string;
  createdAt: Date;
  sessionId: string | null;
  deviceType: 'mobile' | 'web' | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly users: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  // Passport ya verificó firma y expiración. Cargamos el user para confirmar
  // que sigue existiendo y exponer datos seguros (nunca el password_hash).
  // La validación de la SESIÓN web (existe, no expiró, reauth) la hace
  // JwtAuthGuard → SessionActivityService.
  async validate(payload: JwtPayload): Promise<AuthUser> {
    const user = await this.users.findByUsername(payload.username);
    if (!user || user.id !== payload.sub) {
      throw new UnauthorizedException();
    }
    return {
      id: user.id,
      username: user.username,
      createdAt: user.createdAt,
      sessionId: payload.sid ?? null,
      deviceType: payload.dt ?? null,
    };
  }
}
