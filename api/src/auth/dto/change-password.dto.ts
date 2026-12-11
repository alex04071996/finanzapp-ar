import { IsOptional, IsString, MinLength } from 'class-validator';

export class ChangePasswordDto {
  // Opcional (v1.2-A): cuando password_is_default===true (primer uso), el
  // usuario ya autenticó por JWT y no se le pide la contraseña actual. Cuando
  // es false, el servicio la exige y la verifica.
  @IsOptional()
  @IsString()
  current_password?: string;

  // new_password !== current_password se valida en el servicio.
  @IsString()
  @MinLength(1) // la política (≥ 12) la aplica el servicio con su mensaje (Fase 13-1)
  new_password!: string;
}
