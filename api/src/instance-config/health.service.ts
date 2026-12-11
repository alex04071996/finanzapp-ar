import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase U-1 — salud real del servidor para GET /api/health:
//  - autoprueba de bcrypt (módulo NATIVO) al arrancar: hash + comparación de
//    una cadena aleatoria; si falla, el health responde 503 y el deploy revierte;
//  - ping a la BD (SELECT 1, con tope de tiempo) en cada consulta.
// Nunca expone detalles: el motivo solo va al log del servidor.
// ─────────────────────────────────────────────────────────────────────────

type BcryptLike = Pick<typeof bcrypt, 'hash' | 'compare'>;
export const DB_PING_TIMEOUT_MS = 2000;

/** true si bcrypt hashea y compara bien (incluido rechazar otra cadena). */
export async function bcryptSelfTest(lib: BcryptLike = bcrypt): Promise<boolean> {
  try {
    const plain = randomBytes(16).toString('hex');
    const hash = await lib.hash(plain, 12);
    return (await lib.compare(plain, hash)) === true && (await lib.compare(`${plain}x`, hash)) === false;
  } catch {
    return false;
  }
}

@Injectable()
export class HealthService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Health');
  private bcryptOk: Promise<boolean> | null = null;

  /** Implementación de bcrypt (las pruebas la sustituyen). */
  lib: BcryptLike = bcrypt;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    void this.bcrypt();
  }

  private bcrypt(): Promise<boolean> {
    this.bcryptOk ??= bcryptSelfTest(this.lib).then((ok) => {
      if (!ok) this.logger.error('Autoprueba de bcrypt FALLÓ: /api/health responderá 503');
      return ok;
    });
    return this.bcryptOk;
  }

  private async dbOk(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), DB_PING_TIMEOUT_MS);
        }),
      ]);
      return true;
    } catch (e) {
      this.logger.error(`Ping a la BD falló: ${e instanceof Error ? e.message : 'error'}`);
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** true = sano (bcrypt y BD). */
  async check(): Promise<boolean> {
    return (await this.bcrypt()) && (await this.dbOk());
  }
}
