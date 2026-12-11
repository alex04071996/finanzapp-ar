import { Type } from 'class-transformer';
import {
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { SecurityQuestionItemDto } from './security-questions.dto';

// Validaciones semánticas (longitudes, formato, confirm, conteo/índices) se
// hacen en el servicio EN ORDEN para devolver el primer error con su mensaje.
// El DTO solo asegura tipos/estructura (whitelist del ValidationPipe global).
export class RegisterDto {
  @IsString()
  username!: string;

  @IsString()
  password!: string;

  @IsString()
  confirm_password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  full_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @IsString()
  invitation_code!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SecurityQuestionItemDto)
  security_questions!: SecurityQuestionItemDto[];
}
