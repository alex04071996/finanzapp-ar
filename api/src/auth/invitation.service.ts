import {
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

// Alfabeto sin caracteres ambiguos al leer en papel (sin O, 0, I, 1, L) → 31
// símbolos. randomInt es insesgado (no usamos byte % n).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function group(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

function generateCode(): string {
  return `FNZ-${group()}-${group()}`;
}

@Injectable()
export class InvitationService {
  constructor(private readonly prisma: PrismaService) {}

  async createCode() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateCode();
      try {
        const row = await this.prisma.invitationCode.create({ data: { code } });
        return { id: row.id, code: row.code, created_at: row.createdAt };
      } catch (e) {
        // Colisión de código único → reintentar.
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ) {
          continue;
        }
        throw e;
      }
    }
    throw new InternalServerErrorException(
      'No se pudo generar un código único, intenta de nuevo',
    );
  }

  async listCodes() {
    const rows = await this.prisma.invitationCode.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      created_at: r.createdAt,
      used: r.usedAt !== null,
      used_at: r.usedAt,
    }));
  }
}
