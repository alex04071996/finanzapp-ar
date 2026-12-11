import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { SetupResponse, SetupStatusResponse } from '@finanzapp/contracts';
import { SetupService } from './setup.service';
import { SetupDto } from './setup.dto';

// Fase 13-1 — modo instalación (públicos). POST con límite de intentos por IP.
@Controller('setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get('status')
  status(): Promise<SetupStatusResponse> {
    return this.setup.status();
  }

  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @UseGuards(ThrottlerGuard)
  @Post()
  @HttpCode(201)
  create(@Body() dto: SetupDto): Promise<SetupResponse> {
    return this.setup.setup(dto);
  }
}
