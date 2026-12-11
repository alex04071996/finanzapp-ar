import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { TermDayBasis, TermInvestmentType, TermReinvestMode, TermSettleKind } from '@finanzapp/contracts';
import { numbersOf, valuesOf } from '../../common/contract-values';

// Fase 10a-1 — contratos: CreateTermInvestmentRequest, UpdateTermInvestmentRequest,
// QuoteTermInvestmentRequest, SettleTermInvestmentRequest, ReinvestTermInvestmentRequest,
// UpsertIsrRateRequest. Las reglas cruzadas (tipo ↔ títulos, fechas) viven en el servicio.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = valuesOf<TermInvestmentType>({ AL_VENCIMIENTO: true, DESCUENTO: true });
const BASES = numbersOf<TermDayBasis>({ 360: true, 365: true });
const SETTLE_KINDS = valuesOf<TermSettleKind>({ maturity: true, withdrawal: true });
const REINVEST_MODES = valuesOf<TermReinvestMode>({ capital: true, capital_interest: true });
const MAX_MONEY = 9_999_999_999.99;

class TermTermsBase {
  @IsIn(BASES) day_basis!: TermDayBasis;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(99.9999) annual_rate!: number;
  @Matches(DATE, { message: 'maturity_date debe ser YYYY-MM-DD' }) maturity_date!: string;
  @IsOptional() @ValidateIf((o) => o.titles !== null) @IsInt() @IsPositive() @Max(100_000_000) titles?: number | null;
  @IsOptional() @ValidateIf((o) => o.face_value !== null) @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) face_value?: number | null;
}

export class NextTermInvestmentDto extends TermTermsBase {
  @IsString() @IsNotEmpty() @MaxLength(120) institution!: string;
  @IsOptional() @ValidateIf((o) => o.name !== null) @IsString() @MaxLength(120) name?: string | null;
  @IsIn(TYPES) type!: TermInvestmentType;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class CreateTermInvestmentDto extends NextTermInvestmentDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount!: number;
  @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date!: string;
  @IsUUID() source_account_id!: string;
  @IsOptional() @IsBoolean() record_outflow?: boolean;
}

export class UpdateTermInvestmentDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) institution?: string;
  @IsOptional() @ValidateIf((o) => o.name !== null) @IsString() @MaxLength(120) name?: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount?: number;
  @IsOptional() @ValidateIf((o) => o.titles !== null) @IsInt() @IsPositive() @Max(100_000_000) titles?: number | null;
  @IsOptional() @ValidateIf((o) => o.face_value !== null) @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) face_value?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(99.9999) annual_rate?: number;
  @IsOptional() @IsIn(BASES) day_basis?: TermDayBasis;
  @IsOptional() @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date?: string;
  @IsOptional() @Matches(DATE, { message: 'maturity_date debe ser YYYY-MM-DD' }) maturity_date?: string;
  @IsOptional() @IsUUID() source_account_id?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class QuoteTermInvestmentDto extends TermTermsBase {
  @IsIn(TYPES) type!: TermInvestmentType;
  @IsOptional() @ValidateIf((o) => o.amount !== null) @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount?: number | null;
  @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date!: string;
}

export class SettleTermInvestmentDto {
  @IsIn(SETTLE_KINDS) kind!: TermSettleKind;
  @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_MONEY) received_amount!: number;
  @IsOptional() @IsUUID() payout_account_id?: string;
}

export class ReinvestTermInvestmentDto extends SettleTermInvestmentDto {
  @IsIn(REINVEST_MODES) mode!: TermReinvestMode;
  @ValidateNested() @Type(() => NextTermInvestmentDto) next!: NextTermInvestmentDto;
}

export class UpsertIsrRateDto {
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(99.9999) rate!: number;
}
