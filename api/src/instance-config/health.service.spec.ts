import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HealthService, bcryptSelfTest } from './health.service';
import { appEnvironment, parseAppEnv } from '../common/app-env';
import { InstanceConfigController } from './instance-config.controller';
import type { PrismaService } from '../prisma/prisma.service';
import type { InstanceConfigService } from './instance-config.service';

// Fase U-1 — /api/health: 200 solo con la autoprueba de bcrypt y la BD sanas;
// si no, 503 {status:'error'} sin detalles (el deploy revierte solo).
const okPrisma = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) } as unknown as PrismaService;
const downPrisma = { $queryRaw: jest.fn().mockRejectedValue(new Error('connection refused at db.example:5432')) } as unknown as PrismaService;
const brokenBcrypt = { hash: jest.fn().mockRejectedValue(new Error('invalid ELF header')), compare: jest.fn() };
const lyingBcrypt = { hash: jest.fn().mockResolvedValue('$2b$12$x'), compare: jest.fn().mockResolvedValue(true) };

function res() {
  const r = { statusCode: 200, status(c: number) { r.statusCode = c; return r; } };
  return r;
}
function controller(h: HealthService) {
  return new InstanceConfigController({} as InstanceConfigService, okPrisma, h);
}

describe('Fase U-1 — health con autoprueba de bcrypt y ping a la BD', () => {
  const prevEnv = process.env.APP_ENV;
  beforeEach(() => { process.env.APP_ENV = 'dev'; });
  afterAll(() => { process.env.APP_ENV = prevEnv; });

  it('la autoprueba pasa con el bcrypt instalado y falla si truena o compara mal', async () => {
    expect(await bcryptSelfTest()).toBe(true);
    expect(await bcryptSelfTest(brokenBcrypt as never)).toBe(false);
    expect(await bcryptSelfTest(lyingBcrypt as never)).toBe(false); // aceptaría cualquier cadena
  });

  it('200 {status:"ok"} con todo sano', async () => {
    const r = res();
    expect(await controller(new HealthService(okPrisma)).health(r as never)).toEqual({ status: 'ok', version: 'dev', environment: 'dev' });
    expect(r.statusCode).toBe(200);
  });

  it('503 {status:"error"} sin detalles si bcrypt falla o la BD no responde', async () => {
    const h = new HealthService(okPrisma);
    h.lib = brokenBcrypt as never;
    let r = res();
    expect(await controller(h).health(r as never)).toEqual({ status: 'error', version: 'dev', environment: 'dev' });
    expect(r.statusCode).toBe(503);
    r = res();
    const body = await controller(new HealthService(downPrisma)).health(r as never);
    expect(body).toEqual({ status: 'error', version: 'dev', environment: 'dev' });
    expect(JSON.stringify(body)).not.toContain('db.example');
    expect(r.statusCode).toBe(503);
  });
});

describe('Fase 10a-1.1 — APP_ENV y environment en el health', () => {
  const prevEnv = process.env.APP_ENV;
  afterEach(() => { process.env.APP_ENV = prevEnv; });

  it.each(['prod', 'dev'] as const)('APP_ENV=%s → environment=%s (y nada más)', async (env) => {
    process.env.APP_ENV = env;
    const body = await controller(new HealthService(okPrisma)).health(res() as never);
    expect(body).toEqual({ status: 'ok', version: 'dev', environment: env });
    expect(Object.keys(body).sort()).toEqual(['environment', 'status', 'version']);
  });

  it('acepta solo prod o dev (recorta espacios)', () => {
    expect(parseAppEnv('prod')).toBe('prod');
    expect(parseAppEnv(' dev\n')).toBe('dev');
  });

  it.each([undefined, '', '  ', 'production', 'development', 'staging', 'PROD'])(
    'sin valor por omisión: APP_ENV=%p → error',
    (raw) => {
      expect(() => parseAppEnv(raw)).toThrow(/APP_ENV inválido/);
    },
  );

  it('el arranque falla si APP_ENV falta o no es válido', () => {
    delete process.env.APP_ENV;
    expect(() => appEnvironment()).toThrow(/sin definir/);
    process.env.APP_ENV = 'staging';
    expect(() => appEnvironment()).toThrow(/"staging"/);
  });

  it('main.ts valida APP_ENV antes de crear la app', () => {
    const src = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    const body = src.slice(src.indexOf('async function bootstrap'));
    expect(body.indexOf('appEnvironment()')).toBeGreaterThan(-1);
    expect(body.indexOf('appEnvironment()')).toBeLessThan(body.indexOf('NestFactory.create'));
  });
});
