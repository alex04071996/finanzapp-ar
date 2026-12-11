import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { MovementCategory, MovementKind, MovementSort, MovementSource } from '@finanzapp/contracts';
import { CATEGORY_LABELS } from '../../common/category-labels';
import { valuesOf } from '../../common/contract-values';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Fase 12-2: la lista sale del tipo (antes faltaban property y broker → 400 al filtrar Inmueble o Bolsa).
export const MOVEMENT_KINDS = valuesOf<MovementKind>({
  expense: true, income: true, interest: true, transfer: true, card_payment: true, adjustment: true,
  loan: true, investment: true, property: true, broker: true, refund: true,
});
export const MOVEMENT_SORTS = valuesOf<MovementSort>({ date_desc: true, date_asc: true, amount_desc: true, amount_asc: true });
export const MOVEMENT_SOURCES = valuesOf<MovementSource>({ credit: true, debit: true });
// Fase 7a-1: toda categoría efectiva (gasto, ingreso y las derivadas).
export const MOVEMENT_CATEGORIES = Object.keys(CATEGORY_LABELS) as MovementCategory[];

// 'true'/'1' (query) o true (body) → true; cualquier otro valor → tal cual (lo rechaza IsBoolean).
const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value;

// Parámetros repetibles (kind=a&kind=b) o separados por coma (kind=a,b).
const toArray = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);
};

// Filtros comunes del feed y de la exportación (contrato: MovementsFilter).
export class MovementsFilterDto {
  @IsOptional() @Matches(DATE_RE, { message: 'from debe ser YYYY-MM-DD' })
  from?: string;

  @IsOptional() @Matches(DATE_RE, { message: 'to debe ser YYYY-MM-DD' })
  to?: string;

  @IsOptional() @IsIn(MOVEMENT_SOURCES)
  source?: MovementSource;

  @IsOptional() @IsUUID()
  account_id?: string;

  @IsOptional() @IsUUID()
  card_id?: string;

  // Fase 3c-2: compras del ciclo + pagos ligados a su tarjeta dentro del periodo.
  @IsOptional() @IsUUID()
  cycle_id?: string;

  @IsOptional() @Transform(toArray) @IsIn(MOVEMENT_KINDS, { each: true })
  kind?: MovementKind[];

  @IsOptional() @Transform(toArray) @IsIn(MOVEMENT_CATEGORIES, { each: true })
  category?: MovementCategory[];

  // Fase 7a-1: gastos/depósitos sin categoría (OR con `category`).
  @IsOptional() @Transform(toBool) @IsBoolean()
  uncategorized?: boolean;

  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @IsOptional() @IsIn(MOVEMENT_SORTS)
  sort?: MovementSort;
}

// GET /api/movements/export — contrato: MovementsExportQuery (filtros + orden, sin paginación).
export class MovementsExportQueryDto extends MovementsFilterDto {}

// GET /api/movements — contrato: MovementsQuery (filtros + orden + paginación por cursor).
export class MovementsQueryDto extends MovementsFilterDto {
  @IsOptional() @IsString() @MaxLength(500)
  cursor?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;
}
