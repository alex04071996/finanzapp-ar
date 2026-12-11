import { ConflictException, Injectable } from '@nestjs/common';
import { User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';

const BCRYPT_COST = 12;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findByUsername(username: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { username } });
  }

  /**
   * Login unificado (v1.2-A): si el identificador contiene '@' se resuelve por
   * email (case-insensitive); si no, por username exacto. El contrato de la API
   * mantiene el campo 'username' — solo cambia cómo se resuelve el usuario.
   */
  findByUsernameOrEmail(identifier: string): Promise<User | null> {
    if (identifier.includes('@')) {
      return this.prisma.user.findFirst({
        where: { email: { equals: identifier, mode: 'insensitive' } },
      });
    }
    return this.findByUsername(identifier);
  }

  /**
   * Crea el usuario inicial SOLO si la tabla está vacía (app de un solo
   * usuario). Si ya existe alguno, lanza ConflictException.
   */
  async createInitialUser(username: string, password: string): Promise<User> {
    const existing = await this.prisma.user.count();
    if (existing > 0) {
      throw new ConflictException('Ya existe un usuario; el registro está cerrado.');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    return this.prisma.user.create({
      data: { username, passwordHash },
    });
  }
}
