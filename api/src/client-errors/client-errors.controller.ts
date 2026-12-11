import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { ClientErrorListResponse, ClientErrorsResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SkipReauth } from '../auth/auth.constants';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { ClientErrorListQueryDto, ClientErrorsDto } from './dto/client-errors.dto';
import { ClientErrorsService } from './client-errors.service';

// Fix C1 — errores del APK: el teléfono los envía al sincronizar; la web los
// consulta (solo lectura) en Ajustes → "Errores de la app".
@UseGuards(JwtAuthGuard)
@Controller('client-errors')
export class ClientErrorsController {
  constructor(private readonly service: ClientErrorsService) {}

  // 10 envíos/min por IP (cada uno ≤ 10 errores). No cuenta como actividad del
  // usuario a efectos de confirmar contraseña (lo manda el teléfono en segundo plano).
  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SkipReauth()
  @HttpCode(HttpStatus.OK)
  record(@CurrentUser() user: AuthUser, @Body() body: ClientErrorsDto): Promise<ClientErrorsResponse> {
    return this.service.record(user.id, body.errors);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ClientErrorListQueryDto): Promise<ClientErrorListResponse> {
    return this.service.list(user.id, q.limit);
  }
}
