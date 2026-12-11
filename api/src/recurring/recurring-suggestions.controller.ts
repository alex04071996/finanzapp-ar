import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type {
  DismissRecurringSuggestionResponse,
  RecurringSuggestionsResponse,
  RecurringSuggestionTemplateResponse,
  ScanRecurringSuggestionsResponse,
} from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { RecurringSuggestionsService } from './recurring-suggestions.service';

// Fase 12-3 — recurrentes detectados (gestión solo en la web; el teléfono solo ve la alerta).
// GET  /api/recurring/suggestions               pendientes
// POST /api/recurring/suggestions/scan          «Buscar ahora»
// GET  /api/recurring/suggestions/:id/template  aceptar = prellenado (no crea nada)
// POST /api/recurring/suggestions/:id/dismiss   descartar (no vuelve nunca)
@UseGuards(JwtAuthGuard)
@Controller('recurring/suggestions')
export class RecurringSuggestionsController {
  constructor(private readonly suggestions: RecurringSuggestionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<RecurringSuggestionsResponse> {
    return this.suggestions.list(user.id);
  }

  @Post('scan')
  @HttpCode(200)
  scan(@CurrentUser() user: AuthUser): Promise<ScanRecurringSuggestionsResponse> {
    return this.suggestions.scan(user.id);
  }

  @Get(':id/template')
  template(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<RecurringSuggestionTemplateResponse> {
    return this.suggestions.template(user.id, id);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  dismiss(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<DismissRecurringSuggestionResponse> {
    return this.suggestions.dismiss(user.id, id);
  }
}
