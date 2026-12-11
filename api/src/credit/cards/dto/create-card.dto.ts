import { IsIn, IsInt, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateCardDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(31)
  cut_off_day!: number;

  @IsInt()
  @Min(1)
  @Max(31)
  payment_due_day!: number;

  // Recordatorio: 1, 2 o 3 días antes del límite de pago.
  @IsIn([1, 2, 3])
  reminder_days_before!: number;
}
