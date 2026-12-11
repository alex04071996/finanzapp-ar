import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { DifferenceType } from '@prisma/client';

export class ClassifyReconciliationDto {
  @IsEnum(DifferenceType)
  difference_type!: DifferenceType;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string;
}
