import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SkipReauth } from '../auth.constants';
import type { SessionActivityService } from '../session/session-activity.service';
import type { AuthUser } from '../strategies/jwt.strategy';
import { JwtAuthGuard } from './jwt-auth.guard';

// Prueba del guard GLOBAL de confirmación de contraseña: la autenticación JWT
// (passport) se simula; lo que se verifica es lo que el guard añade encima.

class Ctrl {
  normal(): void {}
  @SkipReauth()
  exenta(): void {}
}

const user: AuthUser = {
  id: 'u1',
  username: 'admin',
  createdAt: new Date(),
  sessionId: 's1',
  deviceType: 'web',
};

function ctx(
  handler: keyof Ctrl,
  method: string,
  headers: Record<string, string> = {},
): ExecutionContext {
  const req = { user, method, headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => Ctrl.prototype[handler],
    getClass: () => Ctrl,
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard (Fase 3a)', () => {
  const passportCanActivate = jest.spyOn(
    Object.getPrototypeOf(JwtAuthGuard.prototype),
    'canActivate',
  );
  let enforce: jest.Mock;
  let guard: JwtAuthGuard;

  beforeEach(() => {
    passportCanActivate.mockReset().mockResolvedValue(true);
    enforce = jest.fn().mockResolvedValue(undefined);
    guard = new JwtAuthGuard(new Reflector(), {
      enforce,
    } as unknown as SessionActivityService);
  });

  it('sin JWT válido no evalúa la actividad', async () => {
    passportCanActivate.mockResolvedValue(false);
    await expect(guard.canActivate(ctx('normal', 'GET'))).resolves.toBe(false);
    expect(enforce).not.toHaveBeenCalled();
  });

  it('pasa método, X-Background y la marca @SkipReauth al servicio', async () => {
    await guard.canActivate(ctx('normal', 'PATCH', { 'x-background': '1' }));
    expect(enforce).toHaveBeenCalledWith(user, {
      method: 'PATCH',
      background: true,
      skipReauth: false,
    });

    await guard.canActivate(ctx('exenta', 'POST'));
    expect(enforce).toHaveBeenLastCalledWith(user, {
      method: 'POST',
      background: false,
      skipReauth: true,
    });
  });

  it('X-Background con otro valor no cuenta como fondo', async () => {
    await guard.canActivate(ctx('normal', 'GET', { 'x-background': 'true' }));
    expect(enforce.mock.calls[0][1].background).toBe(false);
  });

  it('propaga el 403 REAUTH_REQUIRED del servicio', async () => {
    enforce.mockRejectedValue(
      new ForbiddenException({ statusCode: 403, code: 'REAUTH_REQUIRED' }),
    );
    await expect(guard.canActivate(ctx('normal', 'POST'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
