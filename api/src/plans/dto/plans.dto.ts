import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  NotEquals,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { MovementSource, PlanKind } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';
import { MOVEMENT_SOURCES } from '../../movements/dto/movements-query.dto';
import { IsMovementDate } from '../../common/movement-date.decorator';

const PLAN_KINDS = valuesOf<PlanKind>({ saving: true, purchase: true });

// Fase 8b-1 — contratos: CreatePlanRequest, UpdatePlanRequest, ReorderPlansRequest,
// CreatePlanContributionRequest, CompletePlanRequest.
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreatePlanDto {
  @IsIn(PLAN_KINDS) kind!: PlanKind;
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) target_amount!: number;
  @IsOptional() @ValidateIf((o) => o.target_date !== null) @Matches(DATE, { message: 'target_date debe ser YYYY-MM-DD' }) target_date?: string | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdatePlanDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) target_amount?: number;
  @IsOptional() @ValidateIf((o) => o.target_date !== null) @Matches(DATE, { message: 'target_date debe ser YYYY-MM-DD' }) target_date?: string | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class ReorderPlansDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
}

export class CreatePlanContributionDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @NotEquals(0) @Max(9_999_999_999.99) amount!: number;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

export class PlanMovementDto {
  @IsIn(MOVEMENT_SOURCES) source!: MovementSource;
  @IsUUID() id!: string;
}

export class CompletePlanDto {
  @IsOptional() @ValidateIf((o) => o.movement !== null) @ValidateNested() @Type(() => PlanMovementDto) movement?: PlanMovementDto | null;
}
