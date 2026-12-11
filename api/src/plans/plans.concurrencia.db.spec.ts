import { HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PlansService } from './plans.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `contribute()` y `removeContribution()`
// ya bloquean la meta (`lockActive()`: `SELECT ... FOR UPDATE`) antes de
// releer lo apartado DENTRO de la tx. Grupo (A): solo se confirma el
// mecanismo ya existente, sin tocar código. Dos retiros en paralelo por casi
// todo lo apartado: solo uno se aplica, nunca el apartado en negativo.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_planrace_';

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

(RUN ? describe : describe.skip)('Grupo A — carrera al retirar de una meta (BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const notifications = new NotificationsService(prisma);
  const plans = new PlansService(prisma, notifications);
  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    userId = (await prisma.user.create({ data: { username: `${PREFIX}${Date.now()}`, passwordHash: 'x' } })).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('dos retiros en paralelo por casi todo lo apartado: solo uno se aplica', async () => {
    const p = await plans.create(userId, { kind: 'saving', name: 'Meta planrace', target_amount: 5000 });
    await plans.contribute(userId, p.id, { amount: 1000, date: '2026-11-20' });
    const dto = { amount: -999, date: '2026-11-21' };

    const [s1, s2] = await Promise.all([status(plans.contribute(userId, p.id, dto)), status(plans.contribute(userId, p.id, dto))]);

    expect([s1, s2].sort()).toEqual([0, 400]);
    const after = await plans.detail(userId, p.id);
    expect(after.saved).toBe('1.00'); // 1000 − 999, nunca negativo
  });
});
