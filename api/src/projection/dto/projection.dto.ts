import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';
import type { LoanFrequency, ProjectionHorizon } from '@finanzapp/contracts';
import { numbersOf } from '../../common/contract-values';
import { LOAN_FREQUENCIES } from '../../loans/dto/loans.dto';

const HORIZONS = numbersOf<ProjectionHorizon>({ 3: true, 6: true, 12: true });

// Fase 8b-2 — contratos: UpdateProjectionSettingsRequest y los query de proyección/simulación.
export class ProjectionQueryDto {
  @IsOptional() @Type(() => Number) @IsIn(HORIZONS) horizon?: number;
}

export class SimulateQueryDto {
  @IsOptional() @Type(() => Number) @IsIn(HORIZONS) horizon?: number;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month debe ser YYYY-MM' }) month!: string;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) amount?: number;
  @IsOptional() @IsUUID() plan_id?: string;
  // Fase 9-2: compra a crédito (si viene `credit_term`, los demás son obligatorios salvo el enganche).
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999.99) credit_down?: number;
  @ValidateIf((o) => o.credit_term !== undefined) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1000) credit_rate?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1200) credit_term?: number;
  @ValidateIf((o) => o.credit_term !== undefined) @IsIn(LOAN_FREQUENCIES) credit_frequency?: LoanFrequency;
  @ValidateIf((o) => o.credit_term !== undefined)
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  credit_vat?: boolean;
}

export class UpdateProjectionSettingsDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999.99) cushion!: number;
}
