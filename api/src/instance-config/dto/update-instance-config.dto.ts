import { IsIn, IsOptional, IsString } from 'class-validator';
import type { ReauthTimeoutMinutes } from '@finanzapp/contracts';
import { numbersOf } from '../../common/contract-values';

export const REAUTH_TIMEOUT_OPTIONS = numbersOf<ReauthTimeoutMinutes>({ 0: true, 15: true, 30: true, 60: true });

export class UpdateInstanceConfigDto {
  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsString()
  locale?: string;

  // Preferencia del USUARIO (no de la instancia), Fase 3a: minutos de
  // inactividad antes de pedir la contraseña en sesiones web. 0 = desactivado.
  @IsOptional()
  @IsIn(REAUTH_TIMEOUT_OPTIONS)
  reauth_timeout_minutes?: ReauthTimeoutMinutes;
}
