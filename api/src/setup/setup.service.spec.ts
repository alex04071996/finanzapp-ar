import { HttpException } from '@nestjs/common';
import { SetupService } from './setup.service';

// Fase 13-1 — modo instalación: sin token o con uno incorrecto → 403; correcto → crea el
// administrador; después → cerrado (409); con usuarios nunca se abre.
function fakePrisma(initialUsers = 0) {
  const users: { username: string; passwordIsDefault: boolean }[] = Array.from({ length: initialUsers }, (_, i) => ({ username: `u${i}`, passwordIsDefault: false }));
  const prisma = {
    user: {
      count: async () => users.length,
      create: async ({ data }: { data: { username: string; passwordIsDefault: boolean } }) => (users.push(data), data),
    },
    $executeRaw: async () => 0,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma, users };
}
const status = (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof HttpException ? [e.getStatus(), (e.getResponse() as { code?: string }).code] : e));
const STRONG = 'Mi-clave-muy-larga-2026';

describe('modo instalación', () => {
  it('sin usuarios: genera un token (una vez en el log) y status.required = true', async () => {
    const { prisma } = fakePrisma();
    const s = new SetupService(prisma as never);
    const warn = jest.spyOn((s as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => {});
    const token = await s.openIfEmpty();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain(token!);
    expect(await s.status()).toEqual({ required: true });
  });

  it('sin token o con token incorrecto → 403; correcto → crea el administrador; segundo intento → cerrado', async () => {
    const { prisma, users } = fakePrisma();
    const s = new SetupService(prisma as never);
    jest.spyOn((s as unknown as { logger: { warn: () => void; log: () => void } }).logger, 'warn').mockImplementation(() => {});
    jest.spyOn((s as unknown as { logger: { warn: () => void; log: () => void } }).logger, 'log').mockImplementation(() => {});
    // Fase 13-2 (N-1): cada llamada reinicia el reloj del backoff (sin esperar de verdad), para
    // ejercitar el ORDEN de validación de cada intento, no la espera progresiva en sí (ya
    // cubierta por common/backoff.spec.ts y login-backoff.db.spec.ts).
    const clearBackoff = () => { (s as unknown as { lastFailedAt: Date | null }).lastFailedAt = null; };
    const token = (await s.openIfEmpty())!;
    expect(await status(s.setup({ username: 'ana', password: STRONG }))).toEqual([403, 'SETUP_TOKEN_INVALID']);
    clearBackoff();
    expect(await status(s.setup({ token: token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), username: 'ana', password: STRONG }))).toEqual([403, 'SETUP_TOKEN_INVALID']);
    clearBackoff();
    expect(await status(s.setup({ token, username: 'ana', password: 'corta' }))).toEqual([400, 'VALIDATION_ERROR']);
    clearBackoff();
    expect(await status(s.setup({ token, username: 'a b', password: STRONG }))).toEqual([400, 'VALIDATION_ERROR']);
    clearBackoff();
    expect(users).toHaveLength(0);
    expect(await s.setup({ token, username: 'ana', password: STRONG, full_name: ' Ana ' })).toEqual({ username: 'ana' });
    expect(users).toEqual([{ username: 'ana', passwordHash: expect.any(String), fullName: 'Ana', passwordIsDefault: false }]);
    expect(await s.status()).toEqual({ required: false });
    expect(await status(s.setup({ token, username: 'eve', password: STRONG }))).toEqual([409, 'SETUP_CLOSED']);
    expect(users).toHaveLength(1);
  });

  it('Fase 13-2 (N-1): un 2.º intento inmediato (token correcto o no) cae en el backoff: 429', async () => {
    const { prisma } = fakePrisma();
    const s = new SetupService(prisma as never);
    jest.spyOn((s as unknown as { logger: { warn: () => void; log: () => void } }).logger, 'warn').mockImplementation(() => {});
    const token = (await s.openIfEmpty())!;
    expect(await status(s.setup({ token: 'incorrecto', username: 'ana', password: STRONG }))).toEqual([403, 'SETUP_TOKEN_INVALID']);
    // Sin esperar: el backoff del primer fallo (2 s) sigue activo, incluso con el token correcto
    // (si no, "¿me dejó pasar?" sería un oráculo para adivinar el token sin que el backoff lo frene).
    expect(await status(s.setup({ token, username: 'ana', password: STRONG }))).toEqual([429, undefined]);
  });

  it('con usuarios (una instancia existente) nunca entra en modo instalación', async () => {
    const { prisma } = fakePrisma(1);
    const s = new SetupService(prisma as never);
    expect(await s.openIfEmpty()).toBeNull();
    expect(await s.status()).toEqual({ required: false });
    expect(await status(s.setup({ token: 'cualquiera', username: 'eve', password: STRONG }))).toEqual([409, 'SETUP_CLOSED']);
  });
});
