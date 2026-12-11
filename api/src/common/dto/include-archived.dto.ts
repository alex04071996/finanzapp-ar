import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

// Fix H1: los listados excluyen lo archivado salvo ?include_archived=true.
export class IncludeArchivedQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  include_archived?: boolean;
}
