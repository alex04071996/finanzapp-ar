import { UseInterceptors } from '@nestjs/common';
import { BudgetCheckInterceptor } from '../budget/budget-check.interceptor';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type {
  CategorizeMovementsResponse,
  LinkMovementJobResponse,
  MovementSource,
  MovementsResponse,
  ReverseMovementResponse,
  UpdateMovementCategoryResponse,
} from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { MovementsExportQueryDto, MovementsQueryDto } from './dto/movements-query.dto';
import { MovementsExportService } from './movements-export';
import { MovementsService } from './movements.service';
import { MovementCategoriesService } from './movement-categories.service';
import { CategorizeMovementsDto, UpdateMovementCategoryDto } from './dto/categorize.dto';
import { MOVEMENT_SOURCES } from './dto/movements-query.dto';
import { validationError } from '../common/rejection';
import { xlsxResponse } from '../export/xlsx-response';
import { LinkMovementJobDto } from '../jobs/dto/jobs.dto';
import { MovementReversalService } from './movement-reversal.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';

// GET /api/movements — feed unificado de crédito + débito (Fase 3b).
// GET /api/movements/export — mismo filtro en Excel (Fase 3c-1).
// PATCH /api/movements/:source/:id/category y POST /api/movements/categorize —
// categoría individual y masiva (Fase 7a-1; permitidas aunque esté bloqueado).
// PATCH /api/movements/:source/:id/job — costo ligado a un trabajo o venta (Fase 11-2;
// también aunque esté bloqueado: no mueve saldos).
// POST /api/movements/debit/:id/reverse — anular un pago de tarjeta o un traspaso (Fase 12-1).
@UseGuards(JwtAuthGuard)
@Controller('movements')
export class MovementsController {
  constructor(
    private readonly movements: MovementsService,
    private readonly exporter: MovementsExportService,
    private readonly categories: MovementCategoriesService,
    private readonly reversals: MovementReversalService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: MovementsQueryDto): Promise<MovementsResponse> {
    return this.movements.list(user.id, query);
  }

  @Get('export')
  async export(
    @CurrentUser() user: AuthUser,
    @Query() query: MovementsExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.export(user.id, query));
  }

  // Fase 7a-1: solo la categoría, aunque el movimiento esté bloqueado.
  @Patch(':source/:id/category')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  updateCategory(
    @CurrentUser() user: AuthUser,
    @Param('source') source: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMovementCategoryDto,
  ): Promise<UpdateMovementCategoryResponse> {
    if (!MOVEMENT_SOURCES.includes(source as MovementSource)) throw validationError('source debe ser credit o debit');
    return this.categories.updateOne(user.id, source as MovementSource, id, dto.category);
  }

  // Fase 11-2: ligar un gasto o compra EXISTENTE a un trabajo o venta (o desligarlo).
  @Patch(':source/:id/job')
  linkJob(
    @CurrentUser() user: AuthUser,
    @Param('source') source: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkMovementJobDto,
  ): Promise<LinkMovementJobResponse> {
    if (!MOVEMENT_SOURCES.includes(source as MovementSource)) throw validationError('source debe ser credit o debit');
    return this.categories.linkJob(user.id, source as MovementSource, id, dto.job_id);
  }

  // Fase 12-1: operación inversa ligada (solo débito: pagos de tarjeta y traspasos).
  @Post('debit/:id/reverse')
  reverse(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReverseMovementResponse> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.reversals.reverse(user.id, id, idem));
  }

  // Fase 7a-1: clasificación masiva (lista o filtro), en una transacción.
  @Post('categorize')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  @HttpCode(200)
  categorize(@CurrentUser() user: AuthUser, @Body() dto: CategorizeMovementsDto): Promise<CategorizeMovementsResponse> {
    return this.categories.categorize(user.id, dto);
  }
}
