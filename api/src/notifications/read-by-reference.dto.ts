import { NotificationType } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** PUT /api/notifications/read-by-reference (Fase 12-1). */
export class ReadByReferenceDto {
  @IsEnum(NotificationType) type!: NotificationType;
  @IsString() @IsNotEmpty() @MaxLength(255) reference_id!: string;
}
