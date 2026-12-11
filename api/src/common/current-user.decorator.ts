import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { AuthUser } from '../auth/strategies/jwt.strategy';

// Extrae el usuario autenticado (req.user) que dejó JwtStrategy.validate.
// El user.id sale del JWT, nunca del body.
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return req.user as AuthUser;
  },
);
