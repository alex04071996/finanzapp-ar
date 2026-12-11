import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, Res, StreamableFile, UseFilters, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import type {
  BrokerDetailResponse,
  BrokerMutationResponse,
  BrokersResponse,
  ExpectedDividendResolutionResponse,
  ExpectedDividendsResponse,
  InstrumentDto,
  InstrumentPriceDto,
} from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../common/rejection-code.filter';
import {
  BrokerDepositDto,
  BrokerWithdrawalDto,
  CreateBrokerDto,
  CreateDividendDto,
  CreateInstrumentDto,
  ConfirmExpectedDividendDto,
  CreateTradeDto,
  SetInstrumentPriceDto,
  SkipExpectedDividendDto,
  UpdateBrokerDto,
  UpdateInstrumentDto,
} from './dto/brokers.dto';
import { BrokersService } from './brokers.service';
import { BrokersExportService } from './brokers-export.service';
import { ExpectedDividendsService } from './expected-dividends.service';

// Fase 10b — bolsa (gestión en la web; el móvil lee el paquete). Rutas fijas ANTES de `:id`.
@UseGuards(JwtAuthGuard)
@Controller()
export class BrokersController {
  constructor(
    private readonly brokers: BrokersService,
    private readonly exporter: BrokersExportService,
    private readonly expected: ExpectedDividendsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('brokers')
  list(@CurrentUser() user: AuthUser): Promise<BrokersResponse> {
    return this.brokers.list(user.id);
  }

  @Get('brokers/export')
  async exportAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.exportAll(user.id));
  }

  // Fase 10b-1: dividendos esperados (por confirmar y próximos 60 días).
  @Get('brokers/expected-dividends')
  expectedDividends(@CurrentUser() user: AuthUser): Promise<ExpectedDividendsResponse> {
    return this.expected.list(user.id);
  }

  // Confirmar con el neto real / omitir. También sin conexión (Idempotency-Key; ya
  // resuelta → 409 ALREADY_CONFIRMED).
  @Post('brokers/:id/expected-dividends/confirm')
  @HttpCode(200)
  @UseFilters(RejectionCodeFilter)
  confirmExpected(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmExpectedDividendDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExpectedDividendResolutionResponse> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.expected.confirm(user.id, id, body, idem));
  }

  @Post('brokers/:id/expected-dividends/skip')
  @HttpCode(200)
  @UseFilters(RejectionCodeFilter)
  skipExpected(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SkipExpectedDividendDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExpectedDividendResolutionResponse> {
    return this.idempotency.execute(user.id, req, res, (idem) => this.expected.skip(user.id, id, body, idem));
  }

  @Post('brokers')
  create(@CurrentUser() user: AuthUser, @Body() body: CreateBrokerDto): Promise<BrokerDetailResponse> {
    return this.brokers.create(user.id, body);
  }

  @Get('brokers/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<BrokerDetailResponse> {
    return this.brokers.detail(user.id, id);
  }

  @Patch('brokers/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateBrokerDto): Promise<BrokerDetailResponse> {
    return this.brokers.update(user.id, id, body);
  }

  @Delete('brokers/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ archived: boolean }> {
    return this.brokers.remove(user.id, id);
  }

  @Post('brokers/:id/deposit')
  @HttpCode(HttpStatus.OK)
  deposit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: BrokerDepositDto): Promise<BrokerMutationResponse> {
    return this.brokers.deposit(user.id, id, body);
  }

  @Post('brokers/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: BrokerWithdrawalDto): Promise<BrokerMutationResponse> {
    return this.brokers.withdraw(user.id, id, body);
  }

  @Post('brokers/:id/trades')
  createTrade(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateTradeDto): Promise<BrokerMutationResponse> {
    return this.brokers.createTrade(user.id, id, body);
  }

  @Post('brokers/:id/dividends')
  createDividend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateDividendDto): Promise<BrokerMutationResponse> {
    return this.brokers.createDividend(user.id, id, body);
  }

  @Delete('broker-cash-movements/:id')
  removeCashMovement(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<BrokerMutationResponse> {
    return this.brokers.removeCashMovement(user.id, id);
  }

  @Delete('trades/:id')
  removeTrade(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<BrokerMutationResponse> {
    return this.brokers.removeTrade(user.id, id);
  }

  @Delete('dividends/:id')
  removeDividend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<BrokerMutationResponse> {
    return this.brokers.removeDividend(user.id, id);
  }

  @Post('instruments')
  createInstrument(@CurrentUser() user: AuthUser, @Body() body: CreateInstrumentDto): Promise<InstrumentDto> {
    return this.brokers.createInstrument(user.id, body);
  }

  @Patch('instruments/:id')
  updateInstrument(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateInstrumentDto): Promise<InstrumentDto> {
    return this.brokers.updateInstrument(user.id, id, body);
  }

  @Delete('instruments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeInstrument(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.brokers.removeInstrument(user.id, id);
  }

  @Post('instruments/:id/prices')
  setPrice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SetInstrumentPriceDto): Promise<InstrumentPriceDto> {
    return this.brokers.setPrice(user.id, id, body);
  }

  @Delete('instrument-prices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removePrice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.brokers.removePrice(user.id, id);
  }
}
