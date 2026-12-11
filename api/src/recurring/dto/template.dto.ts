import {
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
import type { RecurringEndType, RecurringFrequency, RecurringKind, RecurringMode } from '@finanzapp/contracts';
import { SELECTABLE_CATEGORIES } from '../../debit/transactions/dto/create-transaction.dto';
import { valuesOf } from '../../common/contract-values';

// Subconjunto intencional: la plantilla `loan_payment` la crean los préstamos (Fase 9-1).
export const KINDS = valuesOf<Exclude<RecurringKind, 'loan_payment'>>({
  debit_expense: true, debit_deposit: true, credit_purchase: true, transfer: true, plan_contribution: true,
});
export const FREQUENCIES = valuesOf<RecurringFrequency>({
  weekly: true, biweekly: true, semimonthly: true, monthly: true, bimonthly: true, every_n_months: true, yearly: true,
});
export const END_TYPES = valuesOf<RecurringEndType>({ none: true, date: true, count: true });
export const MODES = valuesOf<RecurringMode>({ confirm: true, auto: true });
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// PATCH /api/recurring/templates/:id — contrato: UpdateRecurringTemplateRequest.
// Todo opcional; null = quitar (monto → variable, categoría, fin, etc.). Las
// reglas cruzadas (por tipo, modo, fin) las valida el servicio sobre el resultado.
export class UpdateRecurringTemplateDto {
  @IsOptional() @IsUUID() account_id?: string;
  @IsOptional() @IsUUID() to_account_id?: string;
  @IsOptional() @IsUUID() card_id?: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(255)
  description?: string;

  @ValidateIf((o) => o.amount !== null && o.amount !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) // recurring_templates.amount Decimal(12,2)
  amount?: number | null;

  @ValidateIf((o) => o.category !== null && o.category !== undefined)
  @IsIn(SELECTABLE_CATEGORIES, { message: 'category no es una categoría válida' })
  category?: string | null;

  @ValidateIf((o) => o.cashback_percentage !== null && o.cashback_percentage !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100)
  cashback_percentage?: number | null;

  @IsOptional() @IsIn(FREQUENCIES) frequency?: RecurringFrequency;

  @ValidateIf((o) => o.interval_months !== null && o.interval_months !== undefined)
  @IsInt() @Min(2) @Max(60)
  interval_months?: number | null;

  @IsOptional() @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date?: string;
  @IsOptional() @IsIn(END_TYPES) end_type?: RecurringEndType;

  @ValidateIf((o) => o.end_date !== null && o.end_date !== undefined)
  @Matches(DATE, { message: 'end_date debe ser YYYY-MM-DD' })
  end_date?: string | null;

  @ValidateIf((o) => o.max_occurrences !== null && o.max_occurrences !== undefined)
  @IsInt() @Min(1) @Max(1000)
  max_occurrences?: number | null;

  @IsOptional() @IsIn(MODES) mode?: RecurringMode;
}

// POST /api/recurring/templates — contrato: CreateRecurringTemplateRequest.
// (Clase propia, sin heredar de la de PATCH: class-validator sumaría el
// @IsOptional del padre y los campos obligatorios dejarían de validarse.)
export class CreateRecurringTemplateDto {
  @IsIn(KINDS) kind!: RecurringKind;
  @IsOptional() @IsUUID() account_id?: string;
  @IsOptional() @IsUUID() to_account_id?: string;
  @IsOptional() @IsUUID() card_id?: string;
  @IsOptional() @IsUUID() plan_id?: string; // Fase 8b-1: aportación a meta

  @IsString() @IsNotEmpty() @MaxLength(255)
  description!: string;

  // Obligatorio en el cuerpo: número (fijo) o null (variable).
  @ValidateIf((o) => o.amount !== null)
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) // recurring_templates.amount Decimal(12,2)
  amount!: number | null;

  @ValidateIf((o) => o.category !== null && o.category !== undefined)
  @IsIn(SELECTABLE_CATEGORIES, { message: 'category no es una categoría válida' })
  category?: string | null;

  @ValidateIf((o) => o.cashback_percentage !== null && o.cashback_percentage !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100)
  cashback_percentage?: number | null;

  @IsIn(FREQUENCIES) frequency!: RecurringFrequency;

  @ValidateIf((o) => o.interval_months !== null && o.interval_months !== undefined)
  @IsInt() @Min(2) @Max(60)
  interval_months?: number | null;

  @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date!: string;
  @IsIn(END_TYPES) end_type!: RecurringEndType;

  @ValidateIf((o) => o.end_date !== null && o.end_date !== undefined)
  @Matches(DATE, { message: 'end_date debe ser YYYY-MM-DD' })
  end_date?: string | null;

  @ValidateIf((o) => o.max_occurrences !== null && o.max_occurrences !== undefined)
  @IsInt() @Min(1) @Max(1000)
  max_occurrences?: number | null;

  @IsIn(MODES) mode!: RecurringMode;
}

// POST /api/recurring/preview — contrato: RecurringPreviewRequest.
export class RecurringPreviewDto {
  @IsIn(FREQUENCIES) frequency!: RecurringFrequency;
  @ValidateIf((o) => o.interval_months !== null && o.interval_months !== undefined)
  @IsInt() @Min(2) @Max(60)
  interval_months?: number | null;
  @Matches(DATE, { message: 'start_date debe ser YYYY-MM-DD' }) start_date!: string;
  @IsIn(END_TYPES) end_type!: RecurringEndType;
  @ValidateIf((o) => o.end_date !== null && o.end_date !== undefined)
  @Matches(DATE) end_date?: string | null;
  @ValidateIf((o) => o.max_occurrences !== null && o.max_occurrences !== undefined)
  @IsInt() @Min(1) @Max(1000)
  max_occurrences?: number | null;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @IsInt() @Min(1) @Max(24) count?: number;
}

// POST …/occurrences/:date/confirm — contrato: ConfirmOccurrenceRequest.
export class ConfirmOccurrenceDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(9_999_999_999.99) amount?: number;
  @IsOptional() @Matches(DATE, { message: 'date debe ser YYYY-MM-DD' }) date?: string;
}
