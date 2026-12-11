import { IsNumber, IsPositive, IsUUID, Max } from 'class-validator';

// Registro de un pago de tarjeta. Se aplica al ciclo cerrado más reciente con
// deuda o, si no hay, como adelanto al ciclo abierto.
export class PaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99) // L-2 (Fase 13-2): credit_cycles.total_paid Decimal(12,2)
  amount_paid!: number;

  // Cuenta de débito de la que se descuenta el pago.
  @IsUUID()
  debit_account_id!: string;
}
