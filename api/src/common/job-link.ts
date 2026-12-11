import type { Prisma } from '@prisma/client';
import { notFound } from './rejection';

// Fase 11-1 — trabajo de un costo ligado (gasto de débito o compra con tarjeta).
// Cualquier trabajo del usuario (también cobrado o cancelado: un costo puede
// llegar después). `undefined` = no cambia; `null` = desligar.
export async function resolveJobLink(
  db: Pick<Prisma.TransactionClient, 'job'>,
  userId: string,
  jobId: string | null | undefined,
  current: string | null = null,
): Promise<string | null> {
  if (jobId === undefined) return current;
  if (jobId === null) return null;
  if (jobId === current) return current;
  const j = await db.job.findFirst({ where: { id: jobId, userId }, select: { id: true } });
  if (!j) throw notFound('Trabajo no encontrado');
  return jobId;
}
