import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SecurityQuestionItemDto {
  @IsInt()
  @Min(0)
  @Max(9)
  question_index!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  answer!: string;
}

// Exactamente 3 preguntas; índices únicos se validan en el servicio.
export class SetSecurityQuestionsDto {
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => SecurityQuestionItemDto)
  questions!: SecurityQuestionItemDto[];
}
