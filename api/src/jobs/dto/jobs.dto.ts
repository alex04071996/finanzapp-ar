import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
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
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IncomeCategory, JobKind } from '@prisma/client';
import type { JobStatusFilter } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';
import { IsMovementDate } from '../../common/movement-date.decorator';

// Fase 11-1 — contratos: CreateClientRequest, UpdateClientRequest, CreateJobRequest,
// UpdateJobRequest, CancelJobRequest, CreateJobPaymentRequest, QuickSaleRequest.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX = 9_999_999_999.99;
// Fase 11-2: tipo y origen (texto libre; el servicio lo recorta y reutiliza la forma ya escrita).
const KIND_MSG = { message: 'kind debe ser service o item' };

export class CreateClientDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateClientDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class JobExpectedPaymentDto {
  @Matches(DATE, { message: 'due_date debe ser YYYY-MM-DD' }) due_date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) amount!: number;
}

export class CreateJobDto {
  @IsOptional() @ValidateIf((o) => o.client_id !== null) @IsUUID() client_id?: string | null;
  @IsOptional() @IsString() @MaxLength(100) client_name?: string;
  @IsOptional() @IsEnum(JobKind, KIND_MSG) kind?: JobKind;
  @IsOptional() @ValidateIf((o) => o.origin !== null) @IsString() @MaxLength(60) origin?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(255) description!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) agreed_amount!: number;
  @IsOptional() @IsBoolean() invoiced?: boolean;
  @IsOptional() @IsEnum(IncomeCategory, { message: 'income_category no es una fuente válida' }) income_category?: IncomeCategory;
  @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date!: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => JobExpectedPaymentDto)
  expected_payments?: JobExpectedPaymentDto[];
}

export class UpdateJobDto {
  @IsOptional() @ValidateIf((o) => o.client_id !== null) @IsUUID() client_id?: string | null;
  @IsOptional() @IsEnum(JobKind, KIND_MSG) kind?: JobKind;
  @IsOptional() @ValidateIf((o) => o.origin !== null) @IsString() @MaxLength(60) origin?: string | null;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(255) description?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) agreed_amount?: number;
  @IsOptional() @IsBoolean() invoiced?: boolean;
  @IsOptional() @IsEnum(IncomeCategory, { message: 'income_category no es una fuente válida' }) income_category?: IncomeCategory;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => JobExpectedPaymentDto)
  expected_payments?: JobExpectedPaymentDto[];
}

export class CancelJobDto {
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class JobPaymentBreakdownDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) subtotal!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX) vat!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX) isr_withheld?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX) vat_withheld?: number;
}

export class CreateJobPaymentDto {
  @IsUUID() account_id!: string;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) net_amount!: number;
  @IsOptional() @ValidateIf((o) => o.breakdown !== null) @ValidateNested() @Type(() => JobPaymentBreakdownDto) breakdown?: JobPaymentBreakdownDto | null;
  @IsOptional() @IsString() @MaxLength(255) description?: string;
}

export class QuickSaleDto {
  @IsOptional() @ValidateIf((o) => o.client_id !== null) @IsUUID() client_id?: string | null;
  @IsOptional() @IsString() @MaxLength(100) client_name?: string;
  @IsOptional() @IsEnum(JobKind, KIND_MSG) kind?: JobKind;
  @IsOptional() @ValidateIf((o) => o.origin !== null) @IsString() @MaxLength(60) origin?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(255) description!: string;
  @IsUUID() account_id!: string;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) net_amount!: number;
  @IsOptional() @IsBoolean() invoiced?: boolean;
  @IsOptional() @ValidateIf((o) => o.breakdown !== null) @ValidateNested() @Type(() => JobPaymentBreakdownDto) breakdown?: JobPaymentBreakdownDto | null;
  @IsOptional() @IsEnum(IncomeCategory, { message: 'income_category no es una fuente válida' }) income_category?: IncomeCategory;
}

export const JOB_STATUS_FILTERS = valuesOf<JobStatusFilter>({ open: true, collected: true, cancelled: true, all: true });
export class JobsQueryDto {
  @IsOptional() @IsIn(JOB_STATUS_FILTERS) status?: JobStatusFilter;
  @IsOptional() @IsEnum(JobKind, KIND_MSG) kind?: JobKind; // Fase 11-2
  @IsOptional() @IsString() @MaxLength(60) origin?: string; // '' = sin origen
}

/** POST /api/jobs/:id/refunds (Fase 12-1). */
export class CreateJobRefundDto {
  @IsUUID() account_id!: string;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX) amount!: number;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

/** PATCH /api/movements/:source/:id/job (Fase 11-2). */
export class LinkMovementJobDto {
  @ValidateIf((o) => o.job_id !== null) @IsUUID() job_id!: string | null;
}
