import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import type { CategorizeMaxSelected, MovementSource } from '@finanzapp/contracts';
import { SELECTABLE_CATEGORIES } from '../../debit/transactions/dto/create-transaction.dto';
import { MOVEMENT_SOURCES, MovementsFilterDto } from './movements-query.dto';

export const CATEGORIZE_MAX_SELECTED: CategorizeMaxSelected = 1000;

// PATCH /api/movements/:source/:id/category — contrato: UpdateMovementCategoryRequest.
export class UpdateMovementCategoryDto {
  // null = quitar. Presente siempre (undefined → 400).
  @IsIn([...SELECTABLE_CATEGORIES, null], { message: 'category no es una categoría válida' })
  category!: string | null;
}

export class MovementRefDto {
  @IsIn(MOVEMENT_SOURCES)
  source!: MovementSource;

  @IsUUID()
  id!: string;
}

// POST /api/movements/categorize — contrato: CategorizeMovementsRequest.
export class CategorizeMovementsDto {
  @IsIn(SELECTABLE_CATEGORIES, { message: 'category no es una categoría válida' })
  category!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CATEGORIZE_MAX_SELECTED)
  @ValidateNested({ each: true })
  @Type(() => MovementRefDto)
  items?: MovementRefDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => MovementsFilterDto)
  filter?: MovementsFilterDto;

  @IsOptional()
  @IsBoolean()
  dry_run?: boolean;
}
