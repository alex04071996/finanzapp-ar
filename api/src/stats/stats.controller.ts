import { Controller, Get, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { StatsMonthResponse, StatsTrendResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { StatsMonthQueryDto, StatsTrendQueryDto } from './dto/stats-query.dto';
import { StatsService } from './stats.service';
import { StatsExportService } from './stats-export.service';

// Fase 7a-2 — estadísticas de gasto (solo lectura).
@UseGuards(JwtAuthGuard)
@Controller('stats')
export class StatsController {
  constructor(
    private readonly stats: StatsService,
    private readonly exporter: StatsExportService,
  ) {}

  @Get('month')
  month(@CurrentUser() user: AuthUser, @Query() q: StatsMonthQueryDto): Promise<StatsMonthResponse> {
    return this.stats.month(user.id, q.month);
  }

  @Get('trend')
  trend(@CurrentUser() user: AuthUser, @Query() q: StatsTrendQueryDto): Promise<StatsTrendResponse> {
    return this.stats.trend(user.id, q.to, q.months);
  }

  @Get('export')
  async export(
    @CurrentUser() user: AuthUser,
    @Query() q: StatsMonthQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id, q.month));
  }
}
