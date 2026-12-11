import { PrismaService } from '../prisma/prisma.service';
import { ISR_WITHHOLDING_RATES, seedMinimal } from './minimal-seed';

// Fase 13-1 — semilla mínima: idempotente, sin usuarios, no pisa tasas editadas.
const RUN = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'production';

(RUN ? describe : describe.skip)('Fase 13-1 — semilla mínima (BD de dev)', () => {
  const prisma = new PrismaService();
  afterAll(() => prisma.$disconnect());

  it('deja instance_config y las tasas de ISR; repetirla no cambia nada ni crea usuarios', async () => {
    const users = await prisma.user.count();
    await seedMinimal(prisma);
    const again = await seedMinimal(prisma);
    expect(again).toEqual({ instanceConfig: 'kept', isrRatesCreated: 0 });
    expect(await prisma.instanceConfig.count({ where: { id: 'default' } })).toBe(1);
    const years = (await prisma.isrWithholdingRate.findMany({ where: { year: { in: ISR_WITHHOLDING_RATES.map((r) => r.year) } } })).map((r) => r.year);
    expect(years.sort()).toEqual(ISR_WITHHOLDING_RATES.map((r) => r.year));
    expect(await prisma.user.count()).toBe(users);
  });
});
