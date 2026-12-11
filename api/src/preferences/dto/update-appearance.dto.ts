import { IsIn, IsOptional } from 'class-validator';
import type { ThemeAccent, ThemeMode } from '@finanzapp/contracts';
import { THEME_ACCENTS, THEME_MODES } from '../theme-values';

// PUT /api/preferences/appearance — contrato: UpdateAppearanceRequest (al menos un campo; lo
// verifica el servicio).
export class UpdateAppearanceDto {
  @IsOptional() @IsIn(THEME_MODES, { message: `mode debe ser ${THEME_MODES.join(', ')}` })
  mode?: ThemeMode;

  @IsOptional() @IsIn(THEME_ACCENTS, { message: 'accent no es un acento de la paleta' })
  accent?: ThemeAccent;
}
