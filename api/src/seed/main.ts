import { PrismaClient } from '@prisma/client';
import { seedMinimal } from './minimal-seed';

// `node dist/seed/main.js` (imagen) o `npm run seed` (dev): semilla mínima idempotente.
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const r = await seedMinimal(prisma);
    console.log(`[Semilla] instance_config: ${r.instanceConfig}; tasas de ISR nuevas: ${r.isrRatesCreated}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: Error) => {
  console.error(`[Semilla] falló: ${e.message}`);
  process.exit(1);
});
