import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import type { AppearancePreference } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { PreferencesService } from './preferences.service';
import { UpdateAppearanceDto } from './dto/update-appearance.dto';

// Fase 12-2 — GET/PUT /api/preferences/appearance. El PUT es idempotente por naturaleza
// (fija valores; repetirlo da lo mismo), así que no usa Idempotency-Key.
@UseGuards(JwtAuthGuard)
@Controller('preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get('appearance')
  appearance(@CurrentUser() user: AuthUser): Promise<AppearancePreference> {
    return this.preferences.appearance(user.id);
  }

  @Put('appearance')
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateAppearanceDto): Promise<AppearancePreference> {
    return this.preferences.updateAppearance(user.id, dto);
  }
}
