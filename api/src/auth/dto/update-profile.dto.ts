import { IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';

// Todos opcionales; el servicio exige que al menos uno venga presente.
export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Length(1, 150)
  full_name?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsString()
  @Length(3, 50)
  username?: string;
}
