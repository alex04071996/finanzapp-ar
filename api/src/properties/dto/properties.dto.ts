import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { PropertyType, ValuationSource } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';
import { IsMovementDate } from '../../common/movement-date.decorator';

// Fase 10a-2 — contratos: CreatePropertyRequest, UpdatePropertyRequest, CreateValuationRequest,
// SellPropertyRequest, LinkLoanPropertyRequest, CreateRentalContractRequest,
// UpdateRentalContractRequest, EndRentalContractRequest, ReceiveDepositRequest,
// ReturnDepositRequest. Las reglas cruzadas (fechas, estados) viven en el servicio.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = valuesOf<PropertyType>({ casa: true, departamento: true, terreno: true, local: true, otro: true });
const SOURCES = valuesOf<ValuationSource>({ appraisal: true, own_estimate: true });
const MAX_MONEY = 9_999_999_999.99;

class InitialValuationDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) value!: number;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @IsIn(SOURCES) source?: ValuationSource;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

class OutflowDto {
  @IsUUID() account_id!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount!: number;
}

export class CreatePropertyDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsIn(TYPES) type!: PropertyType;
  @IsOptional() @ValidateIf((o) => o.location !== null) @IsString() @MaxLength(255) location?: string | null;
  @IsMovementDate({ message: 'purchase_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) purchase_date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) purchase_price!: number;
  @ValidateNested() @Type(() => InitialValuationDto) initial_valuation!: InitialValuationDto;
  @IsOptional() @ValidateIf((o) => o.outflow !== null) @ValidateNested() @Type(() => OutflowDto) outflow?: OutflowDto | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdatePropertyDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsIn(TYPES) type?: PropertyType;
  @IsOptional() @ValidateIf((o) => o.location !== null) @IsString() @MaxLength(255) location?: string | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class CreateValuationDto {
  @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) value!: number;
  @IsOptional() @IsIn(SOURCES) source?: ValuationSource;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

export class SellPropertyDto {
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) price!: number;
  @IsUUID() account_id!: string;
}

export class LinkLoanPropertyDto {
  @ValidateIf((o) => o.property_id !== null) @IsUUID() property_id!: string | null;
}

export class CreateRentalContractDto {
  @IsString() @IsNotEmpty() @MaxLength(120) tenant!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount!: number;
  @IsInt() @Min(1) @Max(31) payment_day!: number;
  @IsUUID() account_id!: string;
  @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date!: string;
  @IsOptional() @ValidateIf((o) => o.end_date !== null) @Matches(DATE, { message: 'end_date debe ser YYYY-MM-DD' }) end_date?: string | null;
  @IsOptional() @ValidateIf((o) => o.deposit_amount !== null) @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) deposit_amount?: number | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateRentalContractDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) tenant?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount?: number;
  @IsOptional() @ValidateIf((o) => o.end_date !== null) @Matches(DATE, { message: 'end_date debe ser YYYY-MM-DD' }) end_date?: string | null;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class EndRentalContractDto {
  @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date!: string;
}

export class ReceiveDepositDto {
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount!: number;
  @IsOptional() @IsUUID() account_id?: string;
}

export class ReturnDepositDto {
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_MONEY) returned!: number;
  @IsOptional() @IsUUID() account_id?: string;
}

export class ProfitabilityQueryDto {
  @IsOptional() @Matches(DATE, { message: 'from debe ser YYYY-MM-DD' }) from?: string;
  @IsOptional() @Matches(DATE, { message: 'to debe ser YYYY-MM-DD' }) to?: string;
}
