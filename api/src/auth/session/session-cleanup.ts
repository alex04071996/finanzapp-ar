import type { PrismaClient } from '@prisma/client';
import { MOBILE_INACTIVITY_MS } from '../auth.constants';

// Fase 4: borra las sesiones vencidas (job diario 03:30, tras el respaldo de
// las 03:00). Las sesiones no son historial: borrarlas es correcto. El login
// además borra las vencidas del propio usuario.
export async function cleanupExpiredSessions(
  prisma: Pick<PrismaClient, 'session'>,
  now: Date = new Date(),
): Promise<number> {
  const res = await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } });
  return res.count;
}

// Fase 13-2 (M-1/L-5): borra sesiones MÓVILES sin actividad en 14 días (ver
// MOBILE_INACTIVITY_MS). Solo móvil: web ya tiene vigencia absoluta de 7 días
// y el bloqueo de reauth por inactividad, mucho más corto.
export async function cleanupInactiveMobileSessions(
  prisma: Pick<PrismaClient, 'session'>,
  now: Date = new Date(),
): Promise<number> {
  const res = await prisma.session.deleteMany({
    where: { deviceType: 'mobile', lastActivityAt: { lte: new Date(now.getTime() - MOBILE_INACTIVITY_MS) } },
  });
  return res.count;
}
