import type { $Enums } from '@prisma/client';
import type * as C from '@finanzapp/contracts';
import type { SameUnion } from './contract-values';

// Fase 12-2 — los enums de Prisma que validan requests (@IsEnum) son exactamente
// las uniones de contracts. Solo tipos: si divergen, `tsc` falla aquí.
type Checks = [
  SameUnion<$Enums.DeviceType, C.DeviceType>,
  SameUnion<$Enums.AccountType, C.AccountType>,
  SameUnion<$Enums.PaymentFrequency, C.PaymentFrequency>,
  SameUnion<$Enums.DifferenceType, C.DifferenceType>,
  SameUnion<$Enums.NotificationType, C.NotificationType>,
  SameUnion<$Enums.CreditAdjustmentReason, C.CreditAdjustmentReason>,
  SameUnion<$Enums.TransactionCategory, C.TransactionCategory>,
  SameUnion<$Enums.IncomeCategory, C.IncomeCategory>,
  SameUnion<$Enums.JobKind, C.JobKind>,
  SameUnion<$Enums.DebitTxType, C.DebitTxType>,
];
export const PRISMA_ENUMS_MATCH_CONTRACTS: Checks = [true, true, true, true, true, true, true, true, true, true];
