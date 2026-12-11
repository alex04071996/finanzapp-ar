import { UseInterceptors } from '@nestjs/common';
import { BudgetCheckInterceptor } from '../budget/budget-check.interceptor';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type {
  ConfirmOccurrenceResponse,
  PendingOccurrencesResponse,
  RecurringPreviewResponse,
  RecurringTemplate,
  RecurringTemplateDetail,
  SkipOccurrenceResponse,
} from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { DevOnlyGuard } from '../common/guards/dev-only.guard';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../common/rejection-code.filter';
import { civilToday, parseCivilDateOnly } from '../common/timezone';
import { validationError } from '../common/rejection';
import { RecurringTemplatesService } from './recurring-templates.service';
import { RecurringOccurrencesService } from './recurring-occurrences.service';
import {
  ConfirmOccurrenceDto,
  CreateRecurringTemplateDto,
  RecurringPreviewDto,
  UpdateRecurringTemplateDto,
} from './dto/template.dto';

// Fase 8a-1 — movimientos recurrentes. Confirmar/omitir son encolables sin
// conexión: Idempotency-Key opcional y rechazos con `code` (ALREADY_CONFIRMED…).
@UseGuards(JwtAuthGuard)
@Controller('recurring')
export class RecurringController {
  constructor(
    private readonly templates: RecurringTemplatesService,
    private readonly occurrences: RecurringOccurrencesService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('templates')
  list(@CurrentUser() user: AuthUser): Promise<RecurringTemplate[]> {
    return this.templates.list(user.id);
  }

  @Post('templates')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRecurringTemplateDto): Promise<RecurringTemplate> {
    return this.templates.create(user.id, dto);
  }

  @Get('templates/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<RecurringTemplateDetail> {
    return this.templates.detail(user.id, id);
  }

  @Patch('templates/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecurringTemplateDto,
  ): Promise<RecurringTemplate> {
    return this.templates.update(user.id, id, dto);
  }

  @Post('templates/:id/pause')
  @HttpCode(200)
  pause(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<RecurringTemplate> {
    return this.templates.pause(user.id, id);
  }

  @Post('templates/:id/resume')
  @HttpCode(200)
  resume(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<RecurringTemplate> {
    return this.templates.resume(user.id, id);
  }

  @Delete('templates/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.remove(user.id, id);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: RecurringPreviewDto): RecurringPreviewResponse {
    return this.templates.preview(dto);
  }

  @Get('occurrences')
  async pending(@CurrentUser() user: AuthUser): Promise<PendingOccurrencesResponse> {
    return { items: await this.occurrences.pending(user.id) };
  }

  @Post('templates/:id/occurrences/:date/confirm')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  @HttpCode(200)
  @UseFilters(RejectionCodeFilter)
  confirm(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date') date: string,
    @Body() dto: ConfirmOccurrenceDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ConfirmOccurrenceResponse> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.occurrences.confirm(user.id, id, date, dto, idem));
  }

  @Post('templates/:id/occurrences/:date/skip')
  @HttpCode(200)
  @UseFilters(RejectionCodeFilter)
  skip(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date') date: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SkipOccurrenceResponse> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.occurrences.skip(user.id, id, date, idem));
  }

  // Solo desarrollo: genera las ocurrencias del usuario como si "hoy" fuera `date`.
  @Post('trigger/generate')
  @HttpCode(200)
  @UseGuards(DevOnlyGuard)
  trigger(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    let today: Date;
    try {
      today = date ? parseCivilDateOnly(date) : civilToday(new Date());
    } catch {
      throw validationError('date debe ser YYYY-MM-DD');
    }
    return this.occurrences.generateForUser(user.id, today);
  }
}
