import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class AccountBalanceDto {
  @IsUUID()
  account_id!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): monthly_reconciliations.reported_balance Decimal(12,2)
  reported_balance!: number;
}

export class ClosePeriodDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AccountBalanceDto)
  account_balances!: AccountBalanceDto[];
}
