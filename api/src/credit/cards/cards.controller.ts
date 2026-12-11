import { UseInterceptors } from '@nestjs/common';
import { BudgetCheckInterceptor } from '../../budget/budget-check.interceptor';
import {
  ArgumentMetadata,
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  PipeTransform,
  Query,
  Res,
  StreamableFile,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../../common/rejection-code.filter';
import { ParseLimitPipe } from '../../common/parse-limit.pipe';
import type { CreditAdjustment, CreditOverviewResponse, CycleInstallmentsResponse, ReconcileCardResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { IncludeArchivedQueryDto } from '../../common/dto/include-archived.dto';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { CardsService } from './cards.service';
import { CreateCardDto } from './dto/create-card.dto';
import { UpdateCardDto } from './dto/update-card.dto';
import { CyclesService } from '../cycles/cycles.service';
import { CreditOverviewService } from '../overview/credit-overview.service';
import { CreditExportService } from '../export/credit-export.service';
import { PaymentDto } from '../cycles/dto/payment.dto';
import { xlsxResponse as xlsx } from '../../export/xlsx-response';
import { AdjustmentsService } from '../adjustments/adjustments.service';
import { ReconcileCardDto } from '../adjustments/dto/reconcile-card.dto';
import { ResolveNearCutoffDto } from '../cycles/dto/resolve-near-cutoff.dto';

// cycleId: UUID del ciclo o "current" (ciclo abierto).
class CycleIdPipe implements PipeTransform<string, Promise<string>> {
  private readonly uuid = new ParseUUIDPipe();
  async transform(value: string, meta: ArgumentMetadata): Promise<string> {
    // Fase U-1: en Nest 12 ParseUUIDPipe.transform se tipa como string | null | undefined
    // (para los opcionales); aquí el parámetro de ruta siempre trae valor.
    return value === 'current' ? value : ((await this.uuid.transform(value, meta)) ?? value);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('credit/cards')
export class CardsController {
  constructor(
    private readonly cards: CardsService,
    private readonly cycles: CyclesService,
    private readonly overviewSvc: CreditOverviewService,
    private readonly exporter: CreditExportService,
    private readonly adjustments: AdjustmentsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() q: IncludeArchivedQueryDto) {
    return this.cards.findAll(user.id, q.include_archived === true);
  }

  // ── Fase 3c-2 (rutas fijas ANTES de ':id', que exige UUID) ──
  @Get('overview')
  overview(@CurrentUser() user: AuthUser, @Query() q: IncludeArchivedQueryDto): Promise<CreditOverviewResponse> {
    return this.overviewSvc.overview(user.id, q.include_archived === true);
  }

  @Get('export')
  async exportCards(
    @CurrentUser() user: AuthUser,
    @Query() q: IncludeArchivedQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsx(res, await this.exporter.cards(user.id, q.include_archived === true));
  }

  @Get(':cardId/cycles/:cycleId/installments')
  installments(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Param('cycleId', CycleIdPipe) cycleId: string,
  ): Promise<CycleInstallmentsResponse> {
    return this.exporter.installments(user.id, cardId, cycleId);
  }

  @Get(':cardId/cycles/:cycleId/export')
  async exportCycle(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Param('cycleId', CycleIdPipe) cycleId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsx(res, await this.exporter.cycle(user.id, cardId, cycleId));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCardDto) {
    return this.cards.create(user.id, dto);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cards.findOne(user.id, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCardDto,
  ) {
    return this.cards.update(user.id, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cards.remove(user.id, id);
  }
  // Fix H1: restaura una tarjeta archivada (DELETE ahora archiva).
  @Post(':id/unarchive')
  unarchive(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cards.unarchive(user.id, id);
  }


  @Get(':cardId/cycles')
  listCycles(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Query('limit', new DefaultValuePipe(12), new ParseLimitPipe()) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    return this.cards.listCycles(user.id, cardId, limit, offset);
  }

  @Get(':cardId/cycles/current')
  currentCycle(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
  ) {
    return this.cards.getCurrentCycle(user.id, cardId);
  }

  // Registro de pago de tarjeta (reemplaza el cierre manual).
  // Fase 6-1: Idempotency-Key opcional + rechazos con código.
  @Post(':cardId/payment')
  @UseFilters(RejectionCodeFilter)
  registerPayment(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() dto: PaymentDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.idempotency.execute(user.id, req, res, (idem) =>
      this.cycles.registerPayment(user.id, cardId, dto, idem),
    );
  }

  @Post(':cardId/near-cutoff/resolve')
  resolveNearCutoff(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() dto: ResolveNearCutoffDto,
  ) {
    return this.cycles.resolveNearCutoff(user.id, cardId, dto);
  }

  // Fase 12-1: retiradas las rutas 410 POST …/cycles/current/close y …/cycles/:cycleId/reconcile
  // (ningún cliente las llamaba; ahora responden 404).
  // ── Fase 3c-4: conciliación de la deuda real con el banco ──
  @Post(':cardId/reconcile')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  reconcile(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() dto: ReconcileCardDto,
  ): Promise<ReconcileCardResponse> {
    return this.adjustments.reconcile(user.id, cardId, dto);
  }

  @Get(':cardId/adjustments')
  adjustmentsList(
    @CurrentUser() user: AuthUser,
    @Param('cardId', ParseUUIDPipe) cardId: string,
  ): Promise<CreditAdjustment[]> {
    return this.adjustments.list(user.id, cardId);
  }
}
