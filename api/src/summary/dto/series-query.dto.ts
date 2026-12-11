import { IsIn, IsOptional } from 'class-validator';
import type { SeriesRange } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';

export const SERIES_RANGES = valuesOf<SeriesRange>({ '1m': true, '3m': true, '6m': true, '1y': true });

export class SeriesQueryDto {
  @IsOptional()
  @IsIn(SERIES_RANGES)
  range?: SeriesRange;
}
