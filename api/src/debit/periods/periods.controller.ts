import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { xlsxResponse } from '../../export/xlsx-response';
import { DebitExportService } from '../statement/debit-export.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { PeriodsService } from './periods.service';
import { ClosePeriodDto } from './dto/close-period.dto';
import { ClassifyReconciliationDto } from './dto/classify-reconciliation.dto';
import { ParseLimitPipe } from '../../common/parse-limit.pipe';

@UseGuards(JwtAuthGuard)
@Controller('debit/periods')
export class PeriodsController {
  constructor(
    private readonly periods: PeriodsService,
    private readonly exporter: DebitExportService,
  ) {}

  @Get('current')
  current(@CurrentUser() user: AuthUser) {
    return this.periods.getCurrent(user.id);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('limit', new DefaultValuePipe(24), new ParseLimitPipe()) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    return this.periods.list(user.id, limit, offset);
  }

  @Post('current/close')
  close(@CurrentUser() user: AuthUser, @Body() dto: ClosePeriodDto) {
    return this.periods.close(user.id, dto);
  }

  @Post(':periodId/reconciliation/:accountId')
  classify(
    @CurrentUser() user: AuthUser,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: ClassifyReconciliationDto,
  ) {
    return this.periods.classify(user.id, periodId, accountId, dto);
  }

  // Fase 3c-4: corte del periodo en Excel.
  @Get(':periodId/export')
  async export(
    @CurrentUser() user: AuthUser,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.period(user.id, periodId));
  }

  @Get(':periodId/reconciliation')
  reconciliation(
    @CurrentUser() user: AuthUser,
    @Param('periodId', ParseUUIDPipe) periodId: string,
  ) {
    return this.periods.getReconciliation(user.id, periodId);
  }
}
