import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import type { DebitOverviewResponse } from '@finanzapp/contracts';
import { xlsxResponse } from '../../export/xlsx-response';
import { DebitOverviewService } from '../overview/debit-overview.service';
import { DebitExportService } from '../statement/debit-export.service';
import { StatementQueryDto } from './dto/statement-query.dto';
import { IncludeArchivedQueryDto } from '../../common/dto/include-archived.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { AccountsService } from './accounts.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { TransferDto } from './dto/transfer.dto';
import { ConfigureInvestmentDto } from './dto/configure-investment.dto';

@UseGuards(JwtAuthGuard)
@Controller('debit/accounts')
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly overviewService: DebitOverviewService,
    private readonly exporter: DebitExportService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() q: IncludeArchivedQueryDto) {
    return this.accounts.findAll(user.id, q.include_archived === true);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateAccountDto) {
    return this.accounts.create(user.id, dto);
  }

  // Fase 6-1: Idempotency-Key opcional + rechazos con código.
  @Post('transfer')
  @UseFilters(RejectionCodeFilter)
  transfer(
    @CurrentUser() user: AuthUser,
    @Body() dto: TransferDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.idempotency.execute(user.id, req, res, (idem) => this.accounts.transfer(user.id, dto, idem));
  }

  // ── Fase 3c-3 (declaradas antes de ':id') ──
  @Get('overview')
  overview(@CurrentUser() user: AuthUser, @Query() q: IncludeArchivedQueryDto): Promise<DebitOverviewResponse> {
    return this.overviewService.overview(user.id, q.include_archived === true);
  }

  @Get('export')
  async exportAccounts(
    @CurrentUser() user: AuthUser,
    @Query() q: IncludeArchivedQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.accounts(user.id, q.include_archived === true));
  }

  @Get(':id/statement/export')
  async exportStatement(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: StatementQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.statement(user.id, id, q.from, q.to));
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.findOne(user.id, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.accounts.update(user.id, id, dto);
  }

  @Patch(':id/investment-config')
  configureInvestment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfigureInvestmentDto,
  ) {
    return this.accounts.upsertInvestmentConfig(user.id, id, dto);
  }

  // Fix H1: ARCHIVA (no borra). Misma validación y respuesta que antes.
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.remove(user.id, id);
  }

  // Fix H1: restaura una cuenta archivada.
  @Post(':id/unarchive')
  unarchive(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.unarchive(user.id, id);
  }
}
