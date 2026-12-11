import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';

// Bloquea endpoints de uso exclusivo en desarrollo (p. ej. los disparos
// manuales de cron en trigger.controller). En producción (NODE_ENV=production)
// rechaza con 403; en cualquier otro entorno deja pasar.
@Injectable()
export class DevOnlyGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('Endpoint no disponible en producción');
    }
    return true;
  }
}
