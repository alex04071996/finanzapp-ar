import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { PlanDetail, PlansResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { CompletePlanDto, CreatePlanContributionDto, CreatePlanDto, ReorderPlansDto, UpdatePlanDto } from './dto/plans.dto';
import { PlansService } from './plans.service';
import { PlansExportService } from './plans-export.service';

// Fase 8b-1 — metas de ahorro y compras planificadas (gestión solo en la web;
// el móvil las lee del paquete de sync).
@UseGuards(JwtAuthGuard)
@Controller('plans')
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly exporter: PlansExportService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<PlansResponse> {
    return this.plans.list(user.id);
  }

  @Get('export')
  async export(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id));
  }

  @Put('order')
  reorder(@CurrentUser() user: AuthUser, @Body() body: ReorderPlansDto): Promise<PlansResponse> {
    return this.plans.reorder(user.id, body.ids);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<PlanDetail> {
    return this.plans.detail(user.id, id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: CreatePlanDto): Promise<PlanDetail> {
    return this.plans.create(user.id, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdatePlanDto): Promise<PlanDetail> {
    return this.plans.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.plans.remove(user.id, id);
  }

  @Post(':id/contributions')
  contribute(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreatePlanContributionDto): Promise<PlanDetail> {
    return this.plans.contribute(user.id, id, body);
  }

  @Delete(':id/contributions/:cid')
  removeContribution(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('cid', ParseUUIDPipe) cid: string,
  ): Promise<PlanDetail> {
    return this.plans.removeContribution(user.id, id, cid);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  complete(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CompletePlanDto): Promise<PlanDetail> {
    return this.plans.complete(user.id, id, body.movement);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<PlanDetail> {
    return this.plans.cancel(user.id, id);
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.OK)
  reactivate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<PlanDetail> {
    return this.plans.reactivate(user.id, id);
  }
}
