import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { TransactionCategory } from '@prisma/client';
import { IsMovementDate } from '../../../common/movement-date.decorator';

export class CreateTransactionDto {
  @IsUUID()
  card_id!: string;

  // Fecha de compra ingresada por el usuario (YYYY-MM-DD).
  @IsMovementDate({ message: 'transaction_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' })
  transaction_date!: string;

  // Monto TOTAL de la compra (con o sin meses).
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): credit_transactions.amount Decimal(12,2)
  amount!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description!: string;

  @IsBoolean()
  is_installment!: boolean;

  // Requerido (mín. 2) solo si is_installment = true.
  @ValidateIf((o) => o.is_installment === true)
  @IsInt()
  @Min(2)
  total_installments?: number;

  @IsBoolean()
  has_cashback!: boolean;

  // Requerido (0.01–100) solo si has_cashback = true.
  @ValidateIf((o) => o.has_cashback === true)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  cashback_percentage?: number;

  // Categoría opcional (Fix A2). Ausente/null → sin categoría.
  @IsOptional()
  @IsEnum(TransactionCategory)
  category?: TransactionCategory;

  // Fase 10a-2 (opcional): gasto ligado a un inmueble activo.
  @IsOptional()
  @IsUUID()
  property_id?: string | null;
  // Fase 11-1 (solo gastos): costo ligado a un trabajo; null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  job_id?: string | null;
}
