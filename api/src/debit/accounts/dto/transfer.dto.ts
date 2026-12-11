import {
  IsNumber,
  IsPositive,
  IsUUID,
  Max,
} from 'class-validator';
import { IsMovementDate } from '../../../common/movement-date.decorator';

export class TransferDto {
  @IsUUID()
  from_account_id!: string;

  @IsUUID()
  to_account_id!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): debit_transactions.amount Decimal(12,2)
  amount!: number;

  @IsMovementDate({ message: 'transaction_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' })
  transaction_date!: string;
}
