import { PrismaService } from '../../prisma/prisma.service';
import { PeriodsService } from '../../debit/periods/periods.service';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { CyclesService } from '../cycles/cycles.service';
import { CardsService } from '../cards/cards.service';
import { AdjustmentsService } from './adjustments.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-2 (auditoría H-1, grupo A) — `reconcile()` corre en una tx con
// aislamiento SERIALIZABLE: dos conciliaciones en paralelo de la MISMA
// tarjeta y el MISMO estado previsto nunca comitean las dos con la misma
// fotografía de la deuda (Postgres aborta una con un conflicto de
// serialización). Grupo (A): solo se confirma el mecanismo ya existente,
// sin tocar código.
// ─────────────────────────────────────────────────────────────────────────

const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';
const PREFIX = 'zz_adjrace_';

(RUN ? describe : describe.skip)('Grupo A — carrera al conciliar una tarjeta (aislamiento Serializable, BD de dev)', () => {
  jest.setTimeout(60_000);
  const prisma = new PrismaService();
  const periods = new PeriodsService(prisma);
  const accounts = new AccountsService(prisma, periods);
  const cycles = new CyclesService(prisma, accounts);
  const cards = new CardsService(prisma, cycles);
  const adjustments = new AdjustmentsService(prisma, cycles);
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

  it('dos conciliaciones en paralelo con el MISMO saldo previsto: solo una se aplica', async () => {
    const card = await cards.create(userId, { name: 'Tarjeta adjrace', cut_off_day: 10, payment_due_day: 30, reminder_days_before: 2 });
    // Tarjeta recién creada, sin cargos: la deuda real (dinámica) es 0.
    const dto = { bank_balance: 200, expected_app_balance: 0, reason: 'interest' as const };

    const settled = await Promise.allSettled([
      adjustments.reconcile(userId, card.id, dto),
      adjustments.reconcile(userId, card.id, dto),
    ]);

    const succeeded = settled.filter((r) => r.status === 'fulfilled').length;
    expect(succeeded).toBe(1); // nunca las dos comitean: la otra 409 (vista previa obsoleta) o un conflicto de serialización

    const adjs = await prisma.creditAdjustment.findMany({ where: { cardId: card.id } });
    expect(adjs.length).toBe(1);
    const after = await cycles.computeCardBalances(card.id);
    expect(after.totalDebt.toFixed(2)).toBe('200.00'); // un solo cargo de 200, nunca 400
  });
});
