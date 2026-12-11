import {
  IsIn,
  IsOptional,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
} from 'class-validator';
import { DebitTxType } from '@prisma/client';
import { EXPENSE_CATEGORY_LABELS, INCOME_CATEGORY_LABELS } from '../../../common/category-labels';
import { IsMovementDate } from '../../../common/movement-date.decorator';

// Fase 7a-1: categorías que el usuario puede elegir (gasto o ingreso). Que
// corresponda al tipo lo valida el servicio (debitCategoryData).
export const SELECTABLE_CATEGORIES = [...Object.keys(EXPENSE_CATEGORY_LABELS), ...Object.keys(INCOME_CATEGORY_LABELS)];

// El usuario SOLO puede crear deposit o expense.
const USER_TYPES = [DebitTxType.deposit, DebitTxType.expense] as const;

export class CreateDebitTransactionDto {
  @IsUUID()
  account_id!: string;

  @IsIn(USER_TYPES as unknown as string[])
  type!: 'deposit' | 'expense';

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): debit_transactions.amount Decimal(12,2)
  amount!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description!: string;

  @IsMovementDate({ message: 'transaction_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' })
  transaction_date!: string;

  // Fase 7a-1: expense → categoría de gasto; deposit → de ingreso.
  @IsOptional()
  @IsIn(SELECTABLE_CATEGORIES, { message: 'category no es una categoría válida' })
  category?: string;

  // Fase 10a-2 (solo expense): gasto ligado a un inmueble activo.
  @IsOptional()
  @IsUUID()
  property_id?: string | null;
  // Fase 11-1 (solo gastos): costo ligado a un trabajo; null = desligar; ausente = no cambia.
  @IsOptional()
  @IsUUID()
  job_id?: string | null;
}
