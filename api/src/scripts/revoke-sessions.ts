/* eslint-disable no-console */
import { DeviceType, PrismaClient } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3d — uso ÚNICO tras publicar la web nueva: revoca las sesiones creadas
// ANTES del deploy. Decisión del usuario (opción B): TODAS, web y móviles,
// porque Expo web iniciaba sesión como device_type='mobile' (no se distinguen
// de las del APK) y las sesiones se acumulaban. Tras esto, la web nueva y el
// APK piden iniciar sesión una vez.
//
// Borrar la fila de `sessions` invalida al momento el refresh y el access token
// (JwtAuthGuard resuelve el `sid`). Por defecto SOLO ANALIZA (dry-run).
//
// Uso (prod, tras el deploy y ANTES de iniciar sesión en la web nueva):
//   docker exec finanzapp_api node dist/scripts/revoke-sessions.js --before=<ISO> [--apply]
// --before es obligatorio (instante del deploy, ISO 8601 con zona): solo se
// tocan las sesiones con created_at < before.
// ─────────────────────────────────────────────────────────────────────────

const APPLY = process.argv.includes('--apply');
const beforeArg = process.argv.find((a) => a.startsWith('--before='))?.slice('--before='.length);

async function main(): Promise<void> {
  const before = beforeArg ? new Date(beforeArg) : null;
  if (!before || Number.isNaN(before.getTime()) || !/[zZ]|[+-]\d{2}:?\d{2}$/.test(beforeArg ?? '')) {
    console.error('Falta --before=<ISO con zona>, p. ej. --before=2026-11-24T18:00:00Z');
    process.exit(2);
  }
  if (before.getTime() > Date.now()) {
    console.error('--before no puede estar en el futuro');
    process.exit(2);
  }
  const prisma = new PrismaClient();
  try {
    const now = new Date();
    const rows = await prisma.session.findMany({
      where: { createdAt: { lt: before } },
      select: { id: true, deviceType: true, expiresAt: true },
    });
    const kept = await prisma.session.count({ where: { createdAt: { gte: before } } });
    const by = (t: DeviceType) => {
      const all = rows.filter((r) => r.deviceType === t);
      return `${all.length} (${all.filter((r) => r.expiresAt > now).length} vigentes)`;
    };
    console.log(`Sesiones creadas antes de ${before.toISOString()}: ${rows.length}`);
    console.log(`  web:    ${by(DeviceType.web)}`);
    console.log(`  mobile: ${by(DeviceType.mobile)}`);
    console.log(`Sesiones posteriores (se conservan): ${kept}`);
    if (!APPLY) {
      console.log('(dry-run: no se borra nada; --apply para revocar)');
      return;
    }
    const res = await prisma.session.deleteMany({ where: { createdAt: { lt: before } } });
    console.log(`REVOCADAS: ${res.count}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
