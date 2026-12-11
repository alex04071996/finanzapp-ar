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
import { PaymentFrequency } from '@prisma/client';

// Todos opcionales (partial update). cap_amount: null para eliminarlo.
export class UpdateInvestmentConfigDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  @Max(100)
  annual_rate?: number;

  @IsOptional()
  @IsEnum(PaymentFrequency)
  payment_frequency?: PaymentFrequency;

  @IsOptional()
  @IsBoolean()
  weekdays_only?: boolean;

  // Acepta número (> 0) para fijar, o null para eliminar el tope.
  @IsOptional()
  @ValidateIf((o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): acorde a investment_configs.cap_amount Decimal(12,2)
  cap_amount?: number | null;
}

// No se permite cambiar `type` (cash ↔ investment).
export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateInvestmentConfigDto)
  investment_config?: UpdateInvestmentConfigDto;
}
