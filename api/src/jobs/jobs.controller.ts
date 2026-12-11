import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, StreamableFile, UseFilters, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Client, ClientsResponse, JobDetail, JobsResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../common/rejection-code.filter';
import { CancelJobDto, CreateClientDto, CreateJobDto, CreateJobPaymentDto, CreateJobRefundDto, JobsQueryDto, QuickSaleDto, UpdateClientDto, UpdateJobDto } from './dto/jobs.dto';
import { JobsService } from './jobs.service';
import { JobsExportService } from './jobs-export.service';

// Fase 11-1 — ingresos extra (gestión en la web; el móvil registra cobros y ventas
// rápidas, también sin conexión). Rutas fijas ANTES de `:id`.
@UseGuards(JwtAuthGuard)
@Controller()
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly exporter: JobsExportService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // ── Clientes ──
  @Get('clients')
  clients(@CurrentUser() user: AuthUser): Promise<ClientsResponse> {
    return this.jobs.clients(user.id);
  }

  @Post('clients')
  createClient(@CurrentUser() user: AuthUser, @Body() body: CreateClientDto): Promise<Client> {
    return this.jobs.createClient(user.id, body);
  }

  @Patch('clients/:id')
  updateClient(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateClientDto): Promise<Client> {
    return this.jobs.updateClient(user.id, id, body);
  }

  @Delete('clients/:id')
  removeClient(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ message: string }> {
    return this.jobs.removeClient(user.id, id);
  }

  // ── Trabajos ──
  @Get('jobs')
  list(@CurrentUser() user: AuthUser, @Query() q: JobsQueryDto): Promise<JobsResponse> {
    return this.jobs.list(user.id, q.status ?? 'all', undefined, undefined, { kind: q.kind, origin: q.origin });
  }

  @Get('jobs/export')
  async exportAll(@CurrentUser() user: AuthUser, @Query() q: JobsQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.exportAll(user.id, { kind: q.kind, origin: q.origin }));
  }

  // Registro rápido de venta (trabajo + cobro; servicio o artículo). También sin conexión (Idempotency-Key).
  @Post('jobs/quick-sale')
  @HttpCode(201)
  @UseFilters(RejectionCodeFilter)
  quickSale(@CurrentUser() user: AuthUser, @Body() body: QuickSaleDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<JobDetail> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.jobs.quickSale(user.id, body, idem));
  }

  @Post('jobs')
  create(@CurrentUser() user: AuthUser, @Body() body: CreateJobDto): Promise<JobDetail> {
    return this.jobs.create(user.id, body);
  }

  @Get('jobs/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<JobDetail> {
    return this.jobs.detail(user.id, id);
  }

  @Patch('jobs/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateJobDto): Promise<JobDetail> {
    return this.jobs.update(user.id, id, body);
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelJobDto): Promise<JobDetail> {
    return this.jobs.cancel(user.id, id, body);
  }

  @Delete('jobs/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ message: string }> {
    return this.jobs.remove(user.id, id);
  }

  // Cobro de un trabajo abierto. También sin conexión (Idempotency-Key).
  @Post('jobs/:id/payments')
  @HttpCode(201)
  @UseFilters(RejectionCodeFilter)
  addPayment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateJobPaymentDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobDetail> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.jobs.addPayment(user.id, id, body, idem));
  }

  @Delete('jobs/:id/payments/:paymentId')
  removePayment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('paymentId', ParseUUIDPipe) paymentId: string): Promise<JobDetail> {
    return this.jobs.removePayment(user.id, id, paymentId);
  }

  // Fase 12-1: devolución de un trabajo o venta cobrado (solo web).
  @Post('jobs/:id/refunds')
  @HttpCode(201)
  @UseFilters(RejectionCodeFilter)
  addRefund(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateJobRefundDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobDetail> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.jobs.addRefund(user.id, id, body, idem));
  }

  @Delete('jobs/:id/refunds/:refundId')
  removeRefund(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('refundId', ParseUUIDPipe) refundId: string): Promise<JobDetail> {
    return this.jobs.removeRefund(user.id, id, refundId);
  }
}
