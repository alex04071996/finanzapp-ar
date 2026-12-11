import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsString,
  MinLength,
} from 'class-validator';

export class RecoveryFindDto {
  // username o email.
  @IsString()
  @IsNotEmpty()
  identifier!: string;
}

export class RecoveryVerifyDto {
  @IsString()
  @IsNotEmpty()
  recovery_token!: string;

  // 3 respuestas en el mismo orden que las preguntas devueltas por /find.
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(3)
  @IsString({ each: true })
  answers!: string[];
}

export class RecoveryResetDto {
  @IsString()
  @IsNotEmpty()
  reset_token!: string;

  @IsString()
  @MinLength(1) // la política (≥ 12) la aplica el servicio con su mensaje (Fase 13-1)
  new_password!: string;
}
