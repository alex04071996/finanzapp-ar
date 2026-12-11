import { Body, Controller, Get, Param, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { BudgetMonthResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { BudgetMonthQueryDto, UpdateBudgetLimitsDto, UpdateBudgetMonthDto } from './dto/budget.dto';
import { BudgetService } from './budget.service';
import { BudgetExportService } from './budget-export.service';

// Fase 8a-2 — presupuesto mensual (gestión solo desde la web; el móvil lo lee
// del paquete de sync).
@UseGuards(JwtAuthGuard)
@Controller('budget')
export class BudgetController {
  constructor(
    private readonly budget: BudgetService,
    private readonly exporter: BudgetExportService,
  ) {}

  @Get()
  month(@CurrentUser() user: AuthUser, @Query() q: BudgetMonthQueryDto): Promise<BudgetMonthResponse> {
    return this.budget.month(user.id, q.month);
  }

  @Get('export')
  async export(@CurrentUser() user: AuthUser, @Query() q: BudgetMonthQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id, q.month));
  }

  @Put('limits')
  limits(@CurrentUser() user: AuthUser, @Body() body: UpdateBudgetLimitsDto): Promise<BudgetMonthResponse> {
    return this.budget.updateLimits(user.id, body.limits);
  }

  @Put('months/:month')
  monthOverrides(@CurrentUser() user: AuthUser, @Param('month') month: string, @Body() body: UpdateBudgetMonthDto): Promise<BudgetMonthResponse> {
    return this.budget.updateMonth(user.id, month, body.overrides);
  }
}
