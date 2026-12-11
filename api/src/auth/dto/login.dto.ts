import { IsEnum, IsOptional, IsString, Matches, MinLength } from 'class-validator';
import { DeviceType } from '@prisma/client';

export class LoginDto {
  @IsString()
  @MinLength(1)
  username!: string;

  @IsString()
  @MinLength(1)
  password!: string;

  @IsEnum(DeviceType)
  device_type!: DeviceType;

  // Fase 4: UUID estable del dispositivo/navegador (opcional; clientes viejos no lo envían).
  @IsOptional()
  @Matches(/^[0-9a-fA-F-]{16,64}$/, { message: 'device_id inválido' })
  device_id?: string;
}
