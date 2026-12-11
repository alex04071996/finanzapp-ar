import {
  IsBoolean,
  IsIn,
  IsInt,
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
} from 'class-validator';
import type { LoanFrequency, LoanKind, PrepaymentMode } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';
import { IsMovementDate } from '../../common/movement-date.decorator';

// Fase 9-1 — contratos: CreateLoanRequest, UpdateLoanRequest, LoanPreviewRequest,
// CreateLoanPrepaymentRequest, CreateLoanReconciliationRequest.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const LOAN_KINDS = valuesOf<LoanKind>({ personal: true, auto: true, mortgage: true, payroll: true, informal: true });
export const LOAN_FREQUENCIES = valuesOf<LoanFrequency>({ monthly: true, semimonthly: true });
const PREPAYMENT_MODES = valuesOf<PrepaymentMode>({ reduce_term: true, reduce_payment: true });

export class LoanPreviewDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) principal!: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1000) annual_rate!: number;
  @IsInt() @Min(1) @Max(1200) term_payments!: number;
  @IsIn(LOAN_FREQUENCIES) frequency!: LoanFrequency;
  @IsBoolean() vat_on_interest!: boolean;
  @Matches(DATE, { message: 'first_payment_date debe ser YYYY-MM-DD' }) first_payment_date!: string;
}

export class CreateLoanDto {
  @IsIn(LOAN_KINDS) kind!: LoanKind;
  @IsString() @IsNotEmpty() @MaxLength(120) lender!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) principal!: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1000) annual_rate!: number;
  @IsInt() @Min(1) @Max(1200) term_payments!: number;
  @IsIn(LOAN_FREQUENCIES) frequency!: LoanFrequency;
  @IsOptional() @IsBoolean() vat_on_interest?: boolean;
  @Matches(DATE, { message: 'first_payment_date debe ser YYYY-MM-DD' }) first_payment_date!: string;
  @IsMovementDate({ message: 'disbursement_date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) disbursement_date!: string;
  @IsUUID() account_id!: string;
  @IsBoolean() register_disbursement!: boolean;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateLoanDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) lender?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class CreateLoanPrepaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) amount!: number;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsIn(PREPAYMENT_MODES) mode!: PrepaymentMode;
  @IsOptional() @IsBoolean() dry_run?: boolean;
}

export class CreateLoanReconciliationDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999.99) bank_balance!: number;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsBoolean() adopt!: boolean;
}

// ── Fase 9-2 — préstamos otorgados y simulador de crédito ──
export class CreateLoanGivenDto {
  @IsString() @IsNotEmpty() @MaxLength(120) borrower!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) amount!: number;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsUUID() account_id!: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateLoanGivenDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) borrower?: string;
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class CreateLoanCollectionDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) amount!: number;
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsOptional() @IsUUID() account_id?: string;
}

export class CollectLoanGivenDto {
  @IsMovementDate({ message: 'date debe ser una fecha YYYY-MM-DD entre 2000-01-01 y hoy + 5 años' }) date!: string;
  @IsOptional() @IsUUID() account_id?: string;
}

export class CancelLoanGivenDto {
  @IsOptional() @ValidateIf((o) => o.note !== null) @IsString() @MaxLength(200) note?: string | null;
}

export class CreditSimulationDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) price!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999.99) down_payment!: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1000) annual_rate!: number;
  @IsInt() @Min(1) @Max(1200) term_payments!: number;
  @IsIn(LOAN_FREQUENCIES) frequency!: LoanFrequency;
  @IsBoolean() vat_on_interest!: boolean;
  @IsOptional() @Matches(DATE, { message: 'first_payment_date debe ser YYYY-MM-DD' }) first_payment_date?: string;
}
