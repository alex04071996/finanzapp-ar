import { BadRequestException, type ArgumentMetadata } from '@nestjs/common';
import type { ThemeAccent } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { CodedValidationPipe } from '../common/coded-validation.pipe';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { UpdateAppearanceDto } from './dto/update-appearance.dto';
import { THEME_ACCENTS } from './theme-values';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — apariencia por usuario (BD de DESARROLLO, usuario `zz_appearance_*`): por
// omisión system + índigo (sin guardar), PUT guarda y lo lee el otro cliente (GET y paquete),
// un acento o modo fuera de contracts → 400 (mismo pipe global que main.ts).
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_appearance_';
const pipe = new CodedValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const META: ArgumentMetadata = { type: 'body', metatype: UpdateAppearanceDto };

async function status(body: unknown): Promise<number> {
  try {
    await pipe.transform(body, META);
    return 200;
  } catch (e) {
    return e instanceof BadRequestException ? e.getStatus() : -1;
  }
}

describe('Fase 12-2 — validación de la apariencia', () => {
  it('los 12 acentos de la paleta, los 3 modos y ambos juntos se aceptan', async () => {
    expect(THEME_ACCENTS).toHaveLength(12);
    for (const accent of THEME_ACCENTS) expect(await status({ accent })).toBe(200);
    for (const mode of ['light', 'dark', 'system']) expect(await status({ mode })).toBe(200);
    expect(await status({ mode: 'dark', accent: 'teal' })).toBe(200);
  });

  it('acento o modo inválido, o un campo de más → 400', async () => {
    for (const body of [{ accent: 'red' }, { accent: 'INDIGO' }, { accent: '' }, { mode: 'auto' }, { mode: 'dark', color: '#fff' }]) {
      expect(await status(body)).toBe(400);
    }
  });
});

(RUN ? describe : describe.skip)('Fase 12-2 — apariencia (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const service = new PreferencesService(prisma);
  const ctrl = new PreferencesController(service);
  const user = () => ({ id: userId }) as never;
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const old = await prisma.user.findMany({ where: { username: { startsWith: PREFIX } }, select: { id: true } });
    for (const u of old) await prisma.user.delete({ where: { id: u.id } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('por omisión: sistema + índigo, nunca guardada', async () => {
    expect(await ctrl.appearance(user())).toEqual({ mode: 'system', accent: 'indigo', updated_at: null });
  });

  it('PUT guarda solo lo enviado; el otro cliente lo lee igual', async () => {
    const now = new Date('2026-12-03T22:00:00.000Z');
    expect(await service.updateAppearance(userId, { mode: 'dark', accent: 'teal' }, now)).toEqual({ mode: 'dark', accent: 'teal', updated_at: now.toISOString() });
    const later = await ctrl.update(user(), { accent: 'amber' });
    expect([later.mode, later.accent]).toEqual(['dark', 'amber']);
    expect(await ctrl.appearance(user())).toEqual(later); // el teléfono (paquete = este GET) lo ve
  });

  it('sin campos → 400; la BD rechaza un modo fuera del CHECK', async () => {
    await expect(service.updateAppearance(userId, {})).rejects.toMatchObject({ status: 400 });
    await expect(prisma.user.update({ where: { id: userId }, data: { themeMode: 'auto' } })).rejects.toThrow(/users_theme_mode_chk/);
  });

  it('un acento que ya no está en la paleta se sirve como el de omisión', async () => {
    await prisma.user.update({ where: { id: userId }, data: { themeAccent: 'retired' as ThemeAccent } });
    expect((await ctrl.appearance(user())).accent).toBe('indigo');
  });
});
