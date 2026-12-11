/* eslint-disable no-console */
import { DebitTxType, Prisma, PrismaClient } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-2 — ENLACE de pagos de tarjeta HISTÓRICOS (credit_card_id = NULL).
// Por defecto SOLO ANALIZA (dry-run). `--apply` escribe, y solo con autorización
// explícita del usuario (en prod, tras pg_dump).
//
// Criterio: la descripción que escribe registerPayment es exactamente
// "Pago tarjeta: <nombre de la tarjeta>". Se enlaza solo si el nombre coincide
// con UNA tarjeta del mismo usuario (ambiguos y sin coincidencia se reportan y
// NO se tocan). Todas las filas de una misma operación (operation_id) reciben la
// misma tarjeta.
// Validación por tarjeta: Σ pagos enlazados vs Σ total_paid de sus ciclos (la
// diferencia esperable: ajustes manuales de total_paid — conciliaciones, Fix Q).
//
// Uso: docker exec finanzapp_api npx ts-node src/scripts/link-card-payments.ts [--apply]
//      prod: docker exec finanzapp_api node dist/scripts/link-card-payments.js [--apply]
// ─────────────────────────────────────────────────────────────────────────

const APPLY = process.argv.includes('--apply');
const PREFIX = 'Pago tarjeta: ';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const users = await prisma.user.findMany({ select: { id: true, username: true } });
    for (const user of users) {
      const cards = await prisma.creditCard.findMany({ where: { userId: user.id } });
      const byName = new Map<string, typeof cards>();
      for (const c of cards) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);

      const rows = await prisma.debitTransaction.findMany({
        where: { userId: user.id, type: DebitTxType.credit_payment },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      });
      const already = rows.filter((r) => r.creditCardId !== null).length;
      const pending = rows.filter((r) => r.creditCardId === null);
      const plan: { id: string; cardId: string }[] = [];
      const ambiguous: string[] = [];
      const unmatched: string[] = [];
      for (const r of pending) {
        const name = r.description.startsWith(PREFIX) ? r.description.slice(PREFIX.length) : null;
        const matches = name !== null ? (byName.get(name) ?? []) : [];
        if (matches.length === 1) plan.push({ id: r.id, cardId: matches[0]!.id });
        else if (matches.length > 1) ambiguous.push(`${r.transactionDate.toISOString().slice(0, 10)} ${r.description} ${r.amount}`);
        else unmatched.push(`${r.transactionDate.toISOString().slice(0, 10)} "${r.description}" ${r.amount}`);
      }
      // Operaciones: todas sus filas deben quedar con la misma tarjeta.
      const opCards = new Map<string, Set<string>>();
      for (const p of plan) {
        const row = rows.find((r) => r.id === p.id)!;
        if (row.operationId) opCards.set(row.operationId, (opCards.get(row.operationId) ?? new Set()).add(p.cardId));
      }
      const opConflicts = [...opCards.entries()].filter(([, s]) => s.size > 1).map(([op]) => op);

      console.log(`\n══════ Usuario ${user.username}: ${rows.length} filas de pago (${already} ya enlazadas) ══════`);
      console.log(`  Enlazables: ${plan.length} · ambiguas: ${ambiguous.length} · sin coincidencia: ${unmatched.length} · conflictos de operación: ${opConflicts.length}`);
      for (const a of ambiguous) console.log(`  AMBIGUA  ${a}`);
      for (const u of unmatched) console.log(`  SIN TARJETA  ${u}`);

      // Validación por tarjeta (tras el enlace propuesto).
      for (const c of cards) {
        const linked = rows
          .filter((r) => r.creditCardId === c.id || plan.some((p) => p.id === r.id && p.cardId === c.id))
          .reduce((acc, r) => acc.plus(r.amount), new Prisma.Decimal(0));
        const paid = await prisma.creditCycle.aggregate({ where: { cardId: c.id }, _sum: { totalPaid: true } });
        const totalPaid = paid._sum.totalPaid ?? new Prisma.Decimal(0);
        const diff = totalPaid.minus(linked);
        console.log(
          `  ${c.name.padEnd(16)} pagos enlazados ${linked.toFixed(2).padStart(10)} · Σ total_paid ciclos ${totalPaid.toFixed(2).padStart(10)} · diferencia ${diff.toFixed(2).padStart(9)}${c.archivedAt ? ' (archivada)' : ''}`,
        );
      }

      if (APPLY) {
        if (opConflicts.length) throw new Error('Conflictos de operación: no se escribe nada');
        const res = await prisma.$transaction(
          plan.map((p) => prisma.debitTransaction.update({ where: { id: p.id }, data: { creditCardId: p.cardId } })),
        );
        console.log(`  APLICADO: ${res.length} filas enlazadas`);
      } else {
        console.log('  (dry-run: no se escribe nada; --apply para enlazar)');
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
