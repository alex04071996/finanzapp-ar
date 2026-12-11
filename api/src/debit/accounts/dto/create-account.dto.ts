import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AccountType, PaymentFrequency } from '@prisma/client';

export class InvestmentConfigDto {
  // annual_rate como porcentaje (ej. 13 = 13%). Columna Decimal(6,4).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  @Max(100)
  annual_rate!: number;

  @IsEnum(PaymentFrequency)
  payment_frequency!: PaymentFrequency;

  @IsBoolean()
  weekdays_only!: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): investment_configs.cap_amount Decimal(12,2)
  cap_amount?: number;
}

export class CreateAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsEnum(AccountType)
  type!: AccountType;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): debit_accounts.current_balance Decimal(12,2)
  initial_balance?: number;

  // Requerido solo si type='investment'.
  @ValidateIf((o) => o.type === AccountType.investment)
  @IsObject()
  @ValidateNested()
  @Type(() => InvestmentConfigDto)
  investment_config?: InvestmentConfigDto;
}
