import { Prisma, type PrismaClient } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 13-1 — semilla MÍNIMA de una instancia (idempotente; corre en cada arranque del
// contenedor, después de `prisma migrate deploy`): la fila `default` de instance_config y las
// tasas de retención de ISR por intereses (dato público del SAT; editables en Ajustes).
// Sin usuarios ni datos de ejemplo: el administrador se crea con el modo instalación.
// Las categorías y etiquetas viven en el código (enums y @finanzapp/labels), no en la BD.
// ─────────────────────────────────────────────────────────────────────────
export const ISR_WITHHOLDING_RATES: readonly { year: number; rate: string }[] = [
  { year: 2026, rate: '0.90' },
  { year: 2027, rate: '0.68' },
];

export interface SeedResult {
  instanceConfig: 'created' | 'kept';
  isrRatesCreated: number;
}

export async function seedMinimal(prisma: PrismaClient): Promise<SeedResult> {
  const existing = await prisma.instanceConfig.findUnique({ where: { id: 'default' } });
  if (!existing) await prisma.instanceConfig.create({ data: { id: 'default' } });
  const { count } = await prisma.isrWithholdingRate.createMany({
    data: ISR_WITHHOLDING_RATES.map((r) => ({ year: r.year, rate: new Prisma.Decimal(r.rate) })),
    skipDuplicates: true, // una tasa ya cargada (o editada) no se toca
  });
  return { instanceConfig: existing ? 'kept' : 'created', isrRatesCreated: count };
}
