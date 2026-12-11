import {
  IsUUID,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
} from 'class-validator';
import { SELECTABLE_CATEGORIES } from './create-transaction.dto';
import { IsMovementDate } from '../../../common/movement-date.decorator';

// Solo se permiten editar montos, descripción y fecha de movimientos
// deposit/expense. El tipo y la cuenta no son editables.
export class UpdateTransactionDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): debit_transactions.amount Decimal(12,2)
  amount?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsMovementDate({ message: 'transaction_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' })
  transaction_date?: string;

  // Fase 7a-1: null = quitar; ausente = no cambia. Solo si el movimiento es
  // editable (uno bloqueado: PATCH /api/movements/:source/:id/category).
  @IsOptional()
  @IsIn(SELECTABLE_CATEGORIES, { message: 'category no es una categoría válida' })
  category?: string | null;

  // Fase 10a-2 (solo gastos): null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  property_id?: string | null;
  // Fase 11-1 (solo gastos): costo ligado a un trabajo; null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  job_id?: string | null;
}
