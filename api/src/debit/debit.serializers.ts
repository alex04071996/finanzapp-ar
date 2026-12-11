import {
  DebitAccount,
  DebitTransaction,
  InvestmentConfig,
  Prisma,
} from '@prisma/client';
import type {
  MovementCategory,
  DebitAccount as DebitAccountDto,
  DebitTransaction as DebitTransactionDto,
  InvestmentConfig as InvestmentConfigDto,
} from '@finanzapp/contracts';
import { dateStr, isoStr, money } from '../common/serialize';

// Re-export para los importadores existentes (accounts.service, periods.service).
export { dateStr, money } from '../common/serialize';

export function serializeInvestmentConfig(
  c: InvestmentConfig,
): InvestmentConfigDto {
  return {
    annual_rate: money(c.annualRate),
    payment_frequency: c.paymentFrequency,
    weekdays_only: c.weekdaysOnly,
    cap_amount: money(c.capAmount),
  };
}

type AccountWithRelations = DebitAccount & {
  investmentConfig?: InvestmentConfig | null;
  children?: (DebitAccount & { investmentConfig?: InvestmentConfig | null })[];
};

export function serializeAccount(account: AccountWithRelations): DebitAccountDto {
  // Fix H1: un sub-apartado vacío (en 0) se conserva pero se OCULTA → null,
  // igual que cuando no existía (el móvil no cambia).
  const sub =
    account.children?.find((c) => c.isSubAccount && !c.currentBalance.isZero()) ?? null;

  const subBalance = sub ? sub.currentBalance : new Prisma.Decimal(0);
  const totalBalance = account.currentBalance.plus(subBalance);

  return {
    id: account.id,
    name: account.name,
    type: account.type,
    current_balance: money(account.currentBalance),
    is_sub_account: account.isSubAccount,
    parent_id: account.parentId,
    created_at: isoStr(account.createdAt),
    updated_at: isoStr(account.updatedAt),
    investment_config: account.investmentConfig
      ? serializeInvestmentConfig(account.investmentConfig)
      : null,
    sub_account: sub
      ? {
          id: sub.id,
          current_balance: money(sub.currentBalance),
          annual_rate: sub.investmentConfig
            ? money(sub.investmentConfig.annualRate)
            : null,
        }
      : null,
    total_balance: money(totalBalance),
    archived_at: isoStr(account.archivedAt),
  };
}

export function serializeTransaction(t: DebitTransaction): DebitTransactionDto {
  return {
    id: t.id,
    account_id: t.accountId,
    type: t.type,
    amount: money(t.amount),
    description: t.description,
    transaction_date: dateStr(t.transactionDate),
    created_at: isoStr(t.createdAt),
    operation_id: t.operationId,
    credit_card_id: t.creditCardId, // Fase 3c-2
    category: debitCategoryOf(t), // Fase 7a-1
  };
}

// Fase 7a-1: categoría efectiva de una fila de débito (misma regla que el feed).
export function debitCategoryOf(t: Pick<DebitTransaction, 'type' | 'category' | 'incomeCategory'>): MovementCategory | null {
  if (t.type === 'expense') return t.category ?? null;
  if (t.type === 'deposit') return t.incomeCategory ?? null;
  if (t.type === 'interest') return 'RENDIMIENTOS';
  return null;
}
