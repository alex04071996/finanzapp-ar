import {
  IsUUID,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { TransactionCategory } from '@prisma/client';
import { IsMovementDate } from '../../../common/movement-date.decorator';

// Partial update manual. No se permite cambiar card_id (mueve de tarjeta).
export class UpdateTransactionDto {
  @IsOptional()
  @IsMovementDate({ message: 'transaction_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' })
  transaction_date?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): credit_transactions.amount Decimal(12,2)
  amount?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsBoolean()
  is_installment?: boolean;

  @ValidateIf((o) => o.is_installment === true)
  @IsInt()
  @Min(2)
  total_installments?: number;

  @IsOptional()
  @IsBoolean()
  has_cashback?: boolean;

  @ValidateIf((o) => o.has_cashback === true)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  cashback_percentage?: number;

  // Categoría opcional (Fix A2).
  @IsOptional()
  @IsEnum(TransactionCategory)
  category?: TransactionCategory;

  // Fase 10a-2: null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  property_id?: string | null;
  // Fase 11-1 (solo gastos): costo ligado a un trabajo; null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  job_id?: string | null;
}
