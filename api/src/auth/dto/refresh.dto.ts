import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class RefreshDto {
  // Opcional: en clientes web el refresh_token llega por cookie HttpOnly.
  @IsOptional()
  @IsString()
  refresh_token?: string;

  // Fase 4: el cliente móvil ≥ 1.3.0 pide rotación (renovación deslizante).
  @IsOptional()
  @IsBoolean()
  rotate?: boolean;
}
