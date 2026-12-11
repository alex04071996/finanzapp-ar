import { Prisma, type PrismaClient } from '@prisma/client';
import { lastSixAverage } from '../budget/budget-compute';
import { datesBetween } from './recurrence';
import { ruleOf } from './recurring.serializers';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — monto ESPERADO de una plantilla recurrente (única regla, la usan
// el comprometido del presupuesto y la proyección): fijo → su monto; variable →
// promedio de sus últimos 6 pagos registrados ("estimado"); sin historial → null.
// ─────────────────────────────────────────────────────────────────────────

export interface ExpectedAmount {
  amount: Prisma.Decimal | null;
  estimated: boolean;
}

export async function templateAmounts(
  prisma: Pick<PrismaClient, 'recurringOccurrence'>,
  templates: { id: string; amount: Prisma.Decimal | null }[],
): Promise<Map<string, ExpectedAmount>> {
  const variable = templates.filter((t) => t.amount === null).map((t) => t.id);
  const history = variable.length
    ? await prisma.recurringOccurrence.findMany({
        where: { templateId: { in: variable }, status: { in: ['confirmada', 'registrada_auto'] }, amount: { not: null } },
        orderBy: { dueDate: 'desc' },
        select: { templateId: true, amount: true },
      })
    : [];
  const out = new Map<string, ExpectedAmount>();
  for (const t of templates) {
    if (t.amount !== null) out.set(t.id, { amount: t.amount, estimated: false });
    else out.set(t.id, { amount: lastSixAverage(history.filter((h) => h.templateId === t.id).map((h) => h.amount!)), estimated: true });
  }
  return out;
}

type RuleRow = Parameters<typeof ruleOf>[0];

/** Fechas de la regla dentro de [from, to] (plantillas activas; las pausadas no proyectan). */
export function templateDatesIn(t: RuleRow & { status: string; archivedAt: Date | null }, from: Date, to: Date): Date[] {
  if (t.status !== 'active' || t.archivedAt) return [];
  return datesBetween(ruleOf(t), from, to);
}
