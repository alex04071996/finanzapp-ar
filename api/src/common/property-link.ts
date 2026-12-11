import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { notFound } from './rejection';

// Fase 10a-2 — inmueble de un gasto ligado (débito o tarjeta). Solo un inmueble
// ACTIVO del usuario se puede ligar; conservar el vínculo actual siempre se
// permite (`current`), aunque ya esté vendido.
export async function resolvePropertyLink(
  db: Pick<Prisma.TransactionClient, 'property'>,
  userId: string,
  propertyId: string | null | undefined,
  current: string | null = null,
): Promise<string | null> {
  if (propertyId === undefined) return current;
  if (propertyId === null) return null;
  if (propertyId === current) return current;
  const p = await db.property.findFirst({ where: { id: propertyId, userId }, select: { status: true, name: true } });
  if (!p) throw notFound('Inmueble no encontrado');
  if (p.status !== 'active') throw new ConflictException(`El inmueble "${p.name}" ya está vendido`);
  return propertyId;
}
