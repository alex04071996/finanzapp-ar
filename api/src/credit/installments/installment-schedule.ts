import { Prisma } from '@prisma/client';
import { addMonths } from '../../stats/stats-compute';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — calendario de cuotas de compras a meses (función PURA, probada).
// Regla de los ciclos (cycles.service + job de cierre): el ciclo ABIERTO suma la
// cuota de cada plan con installments_remaining > 0 y al cerrarse se descuenta
// una. Un plan con R cuotas restantes se cobra en el ciclo abierto y en los R − 1
// siguientes. Para el flujo, cada cuota cae en el mes del PAGO de su ciclo: el
// pago del ciclo abierto y los meses siguientes, hasta el último cobro real.
// ─────────────────────────────────────────────────────────────────────────

export interface InstallmentPlanRow {
  id: string;
  description: string;
  cardId: string;
  cardName: string;
  installmentAmount: Prisma.Decimal;
  installmentsRemaining: number;
}

export interface ScheduledInstallment {
  transaction_id: string;
  description: string;
  card: string;
  monthly: string;
  first_month: string;
  last_month: string;
}

export function installmentSchedule(
  plans: InstallmentPlanRow[],
  dueMonthByCard: Map<string, string>,
  fallbackMonth: string,
): { byMonth: Map<string, Prisma.Decimal>; items: ScheduledInstallment[] } {
  const byMonth = new Map<string, Prisma.Decimal>();
  const items: ScheduledInstallment[] = [];
  for (const p of plans) {
    if (p.installmentsRemaining <= 0) continue;
    const first = dueMonthByCard.get(p.cardId) ?? fallbackMonth;
    for (let k = 0; k < p.installmentsRemaining; k++) {
      const m = addMonths(first, k);
      byMonth.set(m, (byMonth.get(m) ?? new Prisma.Decimal(0)).plus(p.installmentAmount));
    }
    items.push({
      transaction_id: p.id,
      description: p.description,
      card: p.cardName,
      monthly: p.installmentAmount.toFixed(2),
      first_month: first,
      last_month: addMonths(first, p.installmentsRemaining - 1),
    });
  }
  items.sort((a, b) => a.last_month.localeCompare(b.last_month) || a.description.localeCompare(b.description));
  return { byMonth, items };
}
