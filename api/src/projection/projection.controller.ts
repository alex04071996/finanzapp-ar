import { Body, Controller, Get, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { ProjectionHorizon, ProjectionResponse, ProjectionSimulationResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { ProjectionQueryDto, SimulateQueryDto, UpdateProjectionSettingsDto } from './dto/projection.dto';
import { ProjectionService } from './projection.service';
import { ProjectionExportService } from './projection-export.service';

// Fase 8b-2 — proyección de flujo, prioridad de metas y simulador (solo lectura,
// salvo el colchón). El móvil la lee del paquete de sync.
@UseGuards(JwtAuthGuard)
@Controller('projection')
export class ProjectionController {
  constructor(
    private readonly projection: ProjectionService,
    private readonly exporter: ProjectionExportService,
  ) {}

  @Get()
  get(@CurrentUser() user: AuthUser, @Query() q: ProjectionQueryDto): Promise<ProjectionResponse> {
    return this.projection.projection(user.id, (q.horizon ?? 3) as ProjectionHorizon);
  }

  @Get('simulate')
  simulate(@CurrentUser() user: AuthUser, @Query() q: SimulateQueryDto): Promise<ProjectionSimulationResponse> {
    return this.projection.simulate(user.id, {
      amount: q.amount,
      month: q.month,
      horizon: (q.horizon ?? 12) as ProjectionHorizon,
      planId: q.plan_id,
      credit:
        q.credit_term !== undefined
          ? { down: q.credit_down ?? 0, rate: q.credit_rate!, term: q.credit_term, frequency: q.credit_frequency!, vat: q.credit_vat! }
          : undefined,
    });
  }

  @Get('export')
  async export(@CurrentUser() user: AuthUser, @Query() q: ProjectionQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id, (q.horizon ?? 12) as ProjectionHorizon));
  }

  @Put('settings')
  settings(@CurrentUser() user: AuthUser, @Body() body: UpdateProjectionSettingsDto): Promise<ProjectionResponse> {
    return this.projection.updateSettings(user.id, body.cushion);
  }
}
