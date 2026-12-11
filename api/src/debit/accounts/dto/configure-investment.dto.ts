import { IsBoolean, IsEnum, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { PaymentFrequency } from '@prisma/client';

// Configura la tasa de un apartado de inversión (principal o sub-apartado).
// No toca cap_amount. Campos opcionales: al CREAR se exigen annual_rate y
// payment_frequency (validado en el service).
export class ConfigureInvestmentDto {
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
}
