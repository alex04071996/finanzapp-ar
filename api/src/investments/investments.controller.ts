import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { IsrRatesResponse, TermInvestment, TermInvestmentsResponse, TermQuoteResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { validationError } from '../common/rejection';
import {
  CreateTermInvestmentDto,
  QuoteTermInvestmentDto,
  ReinvestTermInvestmentDto,
  SettleTermInvestmentDto,
  UpdateTermInvestmentDto,
  UpsertIsrRateDto,
} from './dto/investments.dto';
import { InvestmentsService, type TermStatusFilter } from './investments.service';
import { valuesOf } from '../common/contract-values';

const TERM_STATUS_FILTERS = valuesOf<TermStatusFilter>({ active: true, closed: true, all: true });
import { InvestmentsExportService } from './investments-export.service';

// Fase 10a-1 — inversiones a plazo (gestión en la web; el móvil lee el paquete).
// Rutas fijas ANTES de `:id`.
@UseGuards(JwtAuthGuard)
@Controller('investments')
export class InvestmentsController {
  constructor(
    private readonly investments: InvestmentsService,
    private readonly exporter: InvestmentsExportService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string): Promise<TermInvestmentsResponse> {
    if (status !== undefined && !(TERM_STATUS_FILTERS as string[]).includes(status)) throw validationError(`status debe ser ${TERM_STATUS_FILTERS.join(', ')}`);
    return this.investments.list(user.id, (status ?? 'all') as TermStatusFilter);
  }

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  quote(@Body() body: QuoteTermInvestmentDto): Promise<TermQuoteResponse> {
    return this.investments.quote(body);
  }

  @Get('export')
  async exportList(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.exportList(user.id));
  }

  // ── Tasas de ISR por ejercicio (de la instancia) ──
  @Get('isr-rates')
  isrRates(): Promise<IsrRatesResponse> {
    return this.investments.isrRates();
  }

  @Put('isr-rates/:year')
  upsertIsrRate(@Param('year', ParseIntPipe) year: number, @Body() body: UpsertIsrRateDto): Promise<IsrRatesResponse> {
    return this.investments.upsertIsrRate(year, body.rate);
  }

  @Delete('isr-rates/:year')
  deleteIsrRate(@Param('year', ParseIntPipe) year: number): Promise<IsrRatesResponse> {
    return this.investments.deleteIsrRate(year);
  }

  // ── Inversiones ──
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: CreateTermInvestmentDto): Promise<TermInvestment> {
    return this.investments.create(user.id, body);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<TermInvestment> {
    return this.investments.detail(user.id, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateTermInvestmentDto): Promise<TermInvestment> {
    return this.investments.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.investments.remove(user.id, id);
  }

  @Post(':id/settle')
  @HttpCode(HttpStatus.OK)
  settle(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SettleTermInvestmentDto): Promise<TermInvestment> {
    return this.investments.settle(user.id, id, body);
  }

  @Post(':id/reinvest')
  @HttpCode(HttpStatus.OK)
  reinvest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReinvestTermInvestmentDto): Promise<TermInvestment> {
    return this.investments.reinvest(user.id, id, body);
  }
}
