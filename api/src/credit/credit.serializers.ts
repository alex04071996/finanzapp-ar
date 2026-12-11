import {
  CashbackAdjustment,
  CashbackRedemption,
  CreditCard,
  CreditCycle,
  CreditTransaction,
} from '@prisma/client';
import type {
  CreditCard as CreditCardDto,
  CreditCycle as CreditCycleDto,
  CreditCycleSummary as CreditCycleSummaryDto,
  CreditTransaction as CreditTransactionDto,
  CashbackRedemption as CashbackRedemptionDto,
  CashbackAdjustmentRecord as CashbackAdjustmentDto,
} from '@finanzapp/contracts';
import { dateStr, isoStr, money } from '../common/serialize';

// Re-export para los importadores existentes (summary.service, cycles.service).
export { dateStr, money } from '../common/serialize';

export function serializeCard(card: CreditCard): CreditCardDto {
  return {
    id: card.id,
    name: card.name,
    cut_off_day: card.cutOffDay,
    payment_due_day: card.paymentDueDay,
    reminder_days_before: card.reminderDaysBefore,
    cashback_balance: money(card.cashbackBalance),
    created_at: isoStr(card.createdAt),
    archived_at: isoStr(card.archivedAt),
  };
}

// total_charged se sobreescribe con el valor efectivo (dinámico/snapshot)
// desde el servicio; el de la fila es solo el punto de partida.
export function serializeCycle(cycle: CreditCycle): CreditCycleDto {
  return {
    id: cycle.id,
    card_id: cycle.cardId,
    start_date: dateStr(cycle.startDate),
    end_date: dateStr(cycle.endDate),
    payment_due: dateStr(cycle.paymentDue),
    total_charged: money(cycle.totalCharged),
    total_paid: money(cycle.totalPaid),
    status: cycle.status,
    closed_at: isoStr(cycle.closedAt),
  };
}

export function serializeCycleSummary(cycle: CreditCycle): CreditCycleSummaryDto {
  return {
    cycle_id: cycle.id,
    end_date: dateStr(cycle.endDate),
    payment_due: dateStr(cycle.paymentDue),
    total_charged: money(cycle.totalCharged),
  };
}

export function serializeTransaction(t: CreditTransaction): CreditTransactionDto {
  return {
    id: t.id,
    card_id: t.cardId,
    cycle_id: t.cycleId,
    amount: money(t.amount),
    description: t.description,
    transaction_date: dateStr(t.transactionDate),
    is_installment: t.isInstallment,
    total_installments: t.totalInstallments,
    installments_remaining: t.installmentsRemaining,
    installment_amount: money(t.installmentAmount),
    has_cashback: t.hasCashback,
    cashback_percentage: money(t.cashbackPercentage),
    cashback_amount: money(t.cashbackAmount),
    category: t.category,
    created_at: isoStr(t.createdAt),
  };
}

export function serializeRedemption(r: CashbackRedemption): CashbackRedemptionDto {
  return {
    id: r.id,
    card_id: r.cardId,
    amount: money(r.amount),
    description: r.description,
    redeemed_at: isoStr(r.redeemedAt),
  };
}

export function serializeAdjustment(a: CashbackAdjustment): CashbackAdjustmentDto {
  return {
    id: a.id,
    card_id: a.cardId,
    previous_balance: money(a.previousBalance),
    new_balance: money(a.newBalance),
    adjustment_amount: money(a.adjustmentAmount),
    note: a.note,
    created_at: isoStr(a.createdAt),
  };
}
