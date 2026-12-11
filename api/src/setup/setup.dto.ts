import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

// POST /api/setup — contrato: SetupRequest. Tipos aquí; el token, el usuario y la política
// de contraseña los valida el servicio (en ese orden: sin token válido no se revela nada más).
export class SetupDto {
  @IsOptional() @IsString() @MaxLength(200) token?: string;
  @IsOptional() @IsString() @MaxLength(50) username?: string;
  @IsOptional() @IsString() @MaxLength(200) password?: string;
  @IsOptional() @ValidateIf((o) => o.full_name !== null) @IsString() @MaxLength(150) full_name?: string | null;
}
