import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { NetWorthHistoryResponse, SummaryResponse, SummarySeriesResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { SummaryService } from './summary.service';
import { SummarySeriesService } from './summary-series.service';
import { SeriesQueryDto } from './dto/series-query.dto';

@UseGuards(JwtAuthGuard)
@Controller('summary')
export class SummaryController {
  constructor(
    private readonly summary: SummaryService,
    private readonly series: SummarySeriesService,
  ) {}

  @Get()
  getSnapshot(@CurrentUser() user: AuthUser): Promise<SummaryResponse> {
    return this.summary.getSnapshot(user.id);
  }

  // Fase 3b: series diarias (saldos por cuenta + totales) para el dashboard.
  @Get('series')
  getSeries(
    @CurrentUser() user: AuthUser,
    @Query() query: SeriesQueryDto,
  ): Promise<SummarySeriesResponse> {
    return this.series.getSeries(user.id, query.range ?? '1m');
  }

  // Fase 10a-2: patrimonio total (desglose) y su evolución mensual.
  @Get('net-worth')
  getNetWorth(@CurrentUser() user: AuthUser): Promise<NetWorthHistoryResponse> {
    return this.summary.getNetWorthHistory(user.id);
  }
}
