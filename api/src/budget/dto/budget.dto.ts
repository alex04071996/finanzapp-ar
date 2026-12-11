import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsPositive, Matches, Max, ValidateIf, ValidateNested } from 'class-validator';
import type { BudgetKey } from '@finanzapp/contracts';
import { BUDGET_KEYS } from '../budget-compute';

// Fase 8a-2 — contratos: UpdateBudgetLimitsRequest / UpdateBudgetMonthRequest.
export class BudgetItemDto {
  @IsIn(BUDGET_KEYS) key!: BudgetKey;

  // null = quitar el límite (base) o volver al base (ajuste del mes).
  @ValidateIf((o) => o.amount !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99)
  amount!: number | null;
}

export class UpdateBudgetLimitsDto {
  @IsArray()
  @ArrayMaxSize(BUDGET_KEYS.length)
  @ValidateNested({ each: true })
  @Type(() => BudgetItemDto)
  limits!: BudgetItemDto[];
}

export class UpdateBudgetMonthDto {
  @IsArray()
  @ArrayMaxSize(BUDGET_KEYS.length)
  @ValidateNested({ each: true })
  @Type(() => BudgetItemDto)
  overrides!: BudgetItemDto[];
}

export class BudgetMonthQueryDto {
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}
