import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { InstrumentMarket, InstrumentType, TradeSide } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';

// Fase 10b — contratos: CreateBrokerRequest, UpdateBrokerRequest, BrokerDepositRequest,
// BrokerWithdrawalRequest, CreateInstrumentRequest, UpdateInstrumentRequest,
// CreateTradeRequest, CreateDividendRequest, SetInstrumentPriceRequest (+ 10b-1 abajo). Pocos campos
// obligatorios: la fecha es hoy por omisión. Las reglas cruzadas viven en el servicio.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = valuesOf<InstrumentType>({ stock: true, etf: true, fibra: true, other: true });
const MARKETS = valuesOf<InstrumentMarket>({ BMV: true, BIVA: true, SIC: true });
const SIDES = valuesOf<TradeSide>({ buy: true, sell: true });
const MAX_MONEY = 999_999_999.99;
const MAX_QTY = 999_999_999;

export class CreateBrokerDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_MONEY) opening_cash?: number;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateBrokerDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class BrokerDepositDto {
  @IsUUID() account_id!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(MAX_MONEY) amount!: number;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

export class BrokerWithdrawalDto extends BrokerDepositDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_MONEY) yield_part?: number;
}

export class CreateInstrumentDto {
  @IsString() @IsNotEmpty() @MaxLength(30) ticker!: string;
  @IsOptional() @ValidateIf((o) => o.name !== null) @IsString() @MaxLength(120) name?: string | null;
  @IsOptional() @IsIn(TYPES) type?: InstrumentType;
  @IsOptional() @IsIn(MARKETS) market?: InstrumentMarket;
  // Fase 10b-1 — dividendos esperados (las reglas cruzadas, en el servicio).
  @IsOptional() @IsBoolean() pays_dividends?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsInt({ each: true }) @Min(1, { each: true }) @Max(12, { each: true }) dividend_months?: number[];
  @IsOptional() @IsInt() @Min(1) @Max(31) dividend_day?: number;
  @IsOptional() @ValidateIf((o) => o.dividend_per_share !== null) @IsNumber({ maxDecimalPlaces: 6 }) @IsPositive() @Max(MAX_QTY) dividend_per_share?: number | null;
}

export class UpdateInstrumentDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(30) ticker?: string;
  @IsOptional() @ValidateIf((o) => o.name !== null) @IsString() @MaxLength(120) name?: string | null;
  @IsOptional() @IsIn(TYPES) type?: InstrumentType;
  @IsOptional() @IsIn(MARKETS) market?: InstrumentMarket;
  // Fase 10b-1 — dividendos esperados (las reglas cruzadas, en el servicio).
  @IsOptional() @IsBoolean() pays_dividends?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsInt({ each: true }) @Min(1, { each: true }) @Max(12, { each: true }) dividend_months?: number[];
  @IsOptional() @IsInt() @Min(1) @Max(31) dividend_day?: number;
  @IsOptional() @ValidateIf((o) => o.dividend_per_share !== null) @IsNumber({ maxDecimalPlaces: 6 }) @IsPositive() @Max(MAX_QTY) dividend_per_share?: number | null;
}

export class CreateTradeDto {
  @IsOptional() @IsUUID() instrument_id?: string;
  @IsOptional() @ValidateNested() @Type(() => CreateInstrumentDto) instrument?: CreateInstrumentDto;
  @IsIn(SIDES) side!: TradeSide;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsNumber({ maxDecimalPlaces: 6 }) @IsPositive() @Max(MAX_QTY) titles!: number;
  @IsNumber({ maxDecimalPlaces: 6 }) @IsPositive() @Max(MAX_QTY) price!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_MONEY) commission?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_MONEY) vat?: number;
  @IsOptional() @IsBoolean() opening?: boolean;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

export class CreateDividendDto {
  @IsOptional() @ValidateIf((o) => o.instrument_id !== null) @IsUUID() instrument_id?: string | null;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @ValidateIf((o) => o.gross !== null) @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) gross?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_MONEY) withheld?: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) net!: number;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}

export class SetInstrumentPriceDto {
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsNumber({ maxDecimalPlaces: 6 }) @IsPositive() @Max(MAX_QTY) price!: number;
}

// Fase 10b-1 — contratos: ConfirmExpectedDividendRequest, SkipExpectedDividendRequest.
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export class SkipExpectedDividendDto {
  @IsUUID() instrument_id!: string;
  @Matches(MONTH, { message: 'month debe ser YYYY-MM' }) month!: string;
}

export class ConfirmExpectedDividendDto extends SkipExpectedDividendDto {
  @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) net!: number;
  @IsOptional() @ValidateIf((o) => o.gross !== null) @IsNumber({ maxDecimalPlaces: 4 }) @IsPositive() @Max(MAX_MONEY) gross?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_MONEY) withheld?: number;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(255) note?: string | null;
}
