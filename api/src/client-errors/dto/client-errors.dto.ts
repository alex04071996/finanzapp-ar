import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { ClientErrorPlatform, ClientErrorSource } from '@finanzapp/contracts';
import { valuesOf } from '../../common/contract-values';

// Fix C1 — POST /api/client-errors (contrato: ClientErrorsRequest). Los topes de
// longitud hacen que 10 errores quepan holgados en el límite de 100 KB del body.
export const CLIENT_ERROR_PLATFORMS = valuesOf<ClientErrorPlatform>({ android: true, web: true });
export const CLIENT_ERROR_SOURCES = valuesOf<ClientErrorSource>({ boundary: true, global: true, test: true });
export const CLIENT_ERRORS_PER_REQUEST = 10;

export class ClientErrorDto {
  @IsUUID() client_id!: string;
  @IsISO8601({ strict: true }) occurred_at!: string;
  @IsString() @MaxLength(500) message!: string;

  @ValidateIf((o) => o.stack !== null && o.stack !== undefined)
  @IsString() @MaxLength(4000)
  stack!: string | null;

  @ValidateIf((o) => o.component_stack !== null && o.component_stack !== undefined)
  @IsString() @MaxLength(2000)
  component_stack!: string | null;

  @ValidateIf((o) => o.screen !== null && o.screen !== undefined)
  @IsString() @MaxLength(200)
  screen!: string | null;

  @IsString() @MaxLength(20) app_version!: string;
  @IsIn(CLIENT_ERROR_PLATFORMS) platform!: ClientErrorPlatform;
  @IsBoolean() fatal!: boolean;
  @IsIn(CLIENT_ERROR_SOURCES) source!: ClientErrorSource;
}

export class ClientErrorsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CLIENT_ERRORS_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => ClientErrorDto)
  errors!: ClientErrorDto[];
}

export class ClientErrorListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;
}
