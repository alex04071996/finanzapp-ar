import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// GET /api/stats/month y /api/stats/export — contrato: StatsExportQuery.
export class StatsMonthQueryDto {
  @IsOptional() @Matches(MONTH, { message: 'month debe ser YYYY-MM' })
  month?: string;
}

// GET /api/stats/trend.
export class StatsTrendQueryDto {
  @IsOptional() @Matches(MONTH, { message: 'to debe ser YYYY-MM' })
  to?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24)
  months?: number;
}
