import { IsEnum, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CreditAdjustmentReason } from '@prisma/client';
import type { ReconcileCardRequest } from '@finanzapp/contracts';

// POST /credit/cards/:cardId/reconcile (Fase 3c-4).
export class ReconcileCardDto implements ReconcileCardRequest {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): credit_adjustments.bank_balance Decimal(12,2)
  bank_balance!: number;

  @IsEnum(CreditAdjustmentReason)
  reason!: CreditAdjustmentReason;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  note?: string;

  // Deuda que vio el usuario en la vista previa: si cambió al guardar → 409.
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): credit_adjustments.app_balance Decimal(12,2)
  expected_app_balance!: number;
}
