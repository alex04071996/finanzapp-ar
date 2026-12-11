import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { CreditSimulationResponse, LoanDetail, LoanGiven, LoanPreviewResponse, LoanScheduleRow, LoansGivenResponse, LoansResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import {
  CancelLoanGivenDto,
  CollectLoanGivenDto,
  CreateLoanCollectionDto,
  CreateLoanDto,
  CreateLoanGivenDto,
  CreateLoanPrepaymentDto,
  CreateLoanReconciliationDto,
  CreditSimulationDto,
  LoanPreviewDto,
  UpdateLoanDto,
  UpdateLoanGivenDto,
} from './dto/loans.dto';
import { LoansGivenService } from './loans-given.service';
import { LoansService } from './loans.service';
import { LoansExportService } from './loans-export.service';

// Fase 9-1 — préstamos recibidos (gestión en la web; el móvil lee el paquete y
// confirma los pagos por Recurrentes).
@UseGuards(JwtAuthGuard)
@Controller('loans')
export class LoansController {
  constructor(
    private readonly loans: LoansService,
    private readonly exporter: LoansExportService,
    private readonly given: LoansGivenService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<LoansResponse> {
    return this.loans.list(user.id);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  preview(@Body() body: LoanPreviewDto): LoanPreviewResponse {
    return this.loans.preview(body);
  }

  // ── Fase 9-2 (rutas fijas ANTES de `:id`) ──
  @Post('simulate')
  @HttpCode(HttpStatus.OK)
  simulate(@Body() body: CreditSimulationDto): CreditSimulationResponse {
    return this.loans.simulateCredit(body);
  }

  @Get('export')
  async exportList(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.exportList(user.id));
  }

  @Get('given')
  givenList(@CurrentUser() user: AuthUser): Promise<LoansGivenResponse> {
    return this.given.list(user.id);
  }

  @Post('given')
  givenCreate(@CurrentUser() user: AuthUser, @Body() body: CreateLoanGivenDto): Promise<LoanGiven> {
    return this.given.create(user.id, body);
  }

  @Get('given/:id')
  givenDetail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<LoanGiven> {
    return this.given.detail(user.id, id);
  }

  @Patch('given/:id')
  givenUpdate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateLoanGivenDto): Promise<LoanGiven> {
    return this.given.update(user.id, id, body);
  }

  @Post('given/:id/collections')
  givenCollect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateLoanCollectionDto): Promise<LoanGiven> {
    return this.given.collect(user.id, id, body);
  }

  @Post('given/:id/collect')
  @HttpCode(HttpStatus.OK)
  givenCollectRest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CollectLoanGivenDto): Promise<LoanGiven> {
    return this.given.collect(user.id, id, { ...body, amount: 'rest' });
  }

  @Post('given/:id/cancel')
  @HttpCode(HttpStatus.OK)
  givenCancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelLoanGivenDto): Promise<LoanGiven> {
    return this.given.cancel(user.id, id, body);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<LoanDetail> {
    return this.loans.detail(user.id, id);
  }

  @Get(':id/export')
  async export(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id, id));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: CreateLoanDto): Promise<LoanDetail> {
    return this.loans.create(user.id, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateLoanDto): Promise<LoanDetail> {
    return this.loans.update(user.id, id, body);
  }

  @Post(':id/prepayments')
  @HttpCode(HttpStatus.OK)
  prepay(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateLoanPrepaymentDto,
  ): Promise<LoanDetail | { schedule: LoanScheduleRow[]; outstanding: string }> {
    return this.loans.prepay(user.id, id, body);
  }

  @Post(':id/reconciliations')
  @HttpCode(HttpStatus.OK)
  reconcile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateLoanReconciliationDto): Promise<LoanDetail> {
    return this.loans.reconcile(user.id, id, body);
  }
}
