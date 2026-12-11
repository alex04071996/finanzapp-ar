import { IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// Ajuste manual de cashback al valor real del banco (Fix R1). real_balance es
// el balance acumulado que muestra el banco; la diferencia con el balance de la
// app se registra como un CashbackAdjustment.
export class ReconcileCashbackDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): cashback_adjustments.new_balance Decimal(12,2)
  real_balance!: number;

  @IsString()
  @IsOptional()
  @MaxLength(150)
  note?: string;
}
