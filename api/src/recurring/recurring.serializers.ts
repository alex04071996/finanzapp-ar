import type {
  CreditCard,
  DebitAccount,
  Loan,
  Plan,
  DebitTxType,
  Prisma,
  RecurringOccurrence as OccRow,
  RecurringTemplate as TplRow,
} from '@prisma/client';
import type {
  RecurringOccurrence,
  RecurringRef,
  RecurringTemplate,
} from '@finanzapp/contracts';
import { addDays } from '../common/timezone';
import { dateStr, isoStr, money } from '../common/serialize';
import { nextDates, type Rule } from './recurrence';

export type TemplateWithRefs = TplRow & {
  account: DebitAccount | null;
  toAccount: DebitAccount | null;
  card: CreditCard | null;
  plan: Plan | null; // Fase 8b-1
  loan: Loan | null; // Fase 9-1
  // Fase 10a-2: renta (contrato con su inmueble).
  rentalContract?: { id: string; status: string; propertyId: string; property: { name: string } } | null;
};

export const TEMPLATE_INCLUDE = {
  account: true,
  toAccount: true,
  card: true,
  plan: true,
  loan: true,
  rentalContract: { select: { id: true, status: true, propertyId: true, property: { select: { name: true } } } }, // Fase 10a-2
} as const;

export const OCCURRENCE_INCLUDE = {
  creditTransactions: { select: { id: true } },
  debitTransactions: { select: { id: true, type: true, accountId: true, createdAt: true } },
  planContributions: { select: { id: true } }, // Fase 8b-1
} as const;

export type OccurrenceWithLinks = OccRow & {
  creditTransactions: { id: string }[];
  debitTransactions: { id: string; type: DebitTxType; accountId: string; createdAt: Date }[];
  planContributions: { id: string }[];
};

export function ruleOf(t: Pick<TplRow, 'frequency' | 'intervalMonths' | 'startDate' | 'endType' | 'endDate' | 'maxOccurrences'>): Rule {
  return {
    frequency: t.frequency,
    intervalMonths: t.intervalMonths,
    startDate: t.startDate,
    endType: t.endType,
    endDate: t.endDate,
    maxOccurrences: t.maxOccurrences,
  };
}

const ref = (r: { id: string; name: string; archivedAt: Date | null } | null): RecurringRef | null =>
  r ? { id: r.id, name: r.name, archived: r.archivedAt !== null } : null;

export function serializeTemplate(t: TemplateWithRefs, today: Date, pendingCount: number): RecurringTemplate {
  const live = t.status === 'active' && !t.archivedAt;
  return {
    id: t.id,
    kind: t.kind,
    account: ref(t.account),
    to_account: ref(t.toAccount),
    card: ref(t.card),
    plan: t.plan ? { id: t.plan.id, name: t.plan.name, archived: t.plan.status !== 'active' } : null,
    loan: t.loan ? { id: t.loan.id, name: t.loan.lender, archived: t.loan.status !== 'active' } : null,
    rental: t.rentalContract
      ? { id: t.rentalContract.propertyId, name: t.rentalContract.property.name, archived: t.rentalContract.status !== 'active', contract_id: t.rentalContract.id }
      : null, // Fase 10a-2
    description: t.description,
    amount: money(t.amount),
    category: t.category ?? t.incomeCategory ?? null,
    cashback_percentage: money(t.cashbackPercentage),
    frequency: t.frequency,
    interval_months: t.intervalMonths,
    start_date: dateStr(t.startDate),
    end_type: t.endType,
    end_date: dateStr(t.endDate),
    max_occurrences: t.maxOccurrences,
    mode: t.mode,
    status: t.status,
    paused_reason: t.pausedReason,
    next_dates: live ? nextDates(ruleOf(t), addDays(today, 1), 3).map((d) => dateStr(d)) : [],
    pending_count: pendingCount,
    created_at: isoStr(t.createdAt),
    updated_at: isoStr(t.updatedAt),
  };
}

// Movimiento vinculado: la compra, o en débito la fila "principal" (la de salida
// —gasto / traspaso enviado— y, entre ellas, la más antigua), como el feed.
const OUT: DebitTxType[] = ['expense', 'transfer_out', 'credit_payment', 'loan_payment'];
export function movementOf(o: OccurrenceWithLinks): RecurringOccurrence['movement'] {
  if (o.creditTransactions[0]) return { source: 'credit', id: o.creditTransactions[0].id };
  if (!o.debitTransactions.length) return null;
  const rows = [...o.debitTransactions].sort(
    (a, b) => Number(OUT.includes(b.type)) - Number(OUT.includes(a.type)) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return { source: 'debit', id: rows[0]!.id };
}

export function serializeOccurrence(o: OccurrenceWithLinks): RecurringOccurrence {
  return {
    id: o.id,
    template_id: o.templateId,
    due_date: dateStr(o.dueDate),
    status: o.status,
    amount: money(o.amount as Prisma.Decimal | null),
    movement_date: dateStr(o.movementDate),
    resolved_at: isoStr(o.resolvedAt),
    failure: o.failureCode ? { code: o.failureCode, message: o.failureMessage ?? '' } : null,
    movement: movementOf(o),
    contribution_id: o.planContributions[0]?.id ?? null,
  };
}
