import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// Partial update manual (sin @nestjs/mapped-types para no añadir dependencia).
export class UpdateCardDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  cut_off_day?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  payment_due_day?: number;

  @IsOptional()
  @IsIn([1, 2, 3])
  reminder_days_before?: number;
}
