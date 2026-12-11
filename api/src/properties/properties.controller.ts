import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { PropertiesResponse, PropertyDetailResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { xlsxResponse } from '../export/xlsx-response';
import {
  CreatePropertyDto,
  CreateRentalContractDto,
  CreateValuationDto,
  EndRentalContractDto,
  LinkLoanPropertyDto,
  ProfitabilityQueryDto,
  ReceiveDepositDto,
  ReturnDepositDto,
  SellPropertyDto,
  UpdatePropertyDto,
  UpdateRentalContractDto,
} from './dto/properties.dto';
import { PropertiesService } from './properties.service';
import { PropertiesExportService } from './properties-export.service';

// Fase 10a-2 — inmuebles (gestión en la web; el móvil lee el paquete y confirma rentas).
// Rutas fijas ANTES de `:id`.
@UseGuards(JwtAuthGuard)
@Controller()
export class PropertiesController {
  constructor(
    private readonly properties: PropertiesService,
    private readonly exporter: PropertiesExportService,
  ) {}

  @Get('properties')
  list(@CurrentUser() user: AuthUser): Promise<PropertiesResponse> {
    return this.properties.list(user.id);
  }

  @Get('properties/export')
  async exportAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return xlsxResponse(res, await this.exporter.exportAll(user.id));
  }

  @Post('properties')
  create(@CurrentUser() user: AuthUser, @Body() body: CreatePropertyDto): Promise<PropertyDetailResponse> {
    return this.properties.create(user.id, body);
  }

  @Get('properties/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: ProfitabilityQueryDto): Promise<PropertyDetailResponse> {
    return this.properties.detail(user.id, id, q);
  }

  @Patch('properties/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdatePropertyDto): Promise<PropertyDetailResponse> {
    return this.properties.update(user.id, id, body);
  }

  @Delete('properties/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.properties.remove(user.id, id);
  }

  @Post('properties/:id/valuations')
  addValuation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateValuationDto): Promise<PropertyDetailResponse> {
    return this.properties.addValuation(user.id, id, body);
  }

  @Delete('properties/:id/valuations/:valuationId')
  removeValuation(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('valuationId', ParseUUIDPipe) valuationId: string,
  ): Promise<PropertyDetailResponse> {
    return this.properties.removeValuation(user.id, id, valuationId);
  }

  @Post('properties/:id/sell')
  @HttpCode(HttpStatus.OK)
  sell(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SellPropertyDto): Promise<PropertyDetailResponse> {
    return this.properties.sell(user.id, id, body);
  }

  @Post('properties/:id/contracts')
  createContract(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateRentalContractDto): Promise<PropertyDetailResponse> {
    return this.properties.createContract(user.id, id, body);
  }

  @Patch('rental-contracts/:id')
  updateContract(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateRentalContractDto): Promise<PropertyDetailResponse> {
    return this.properties.updateContract(user.id, id, body);
  }

  @Post('rental-contracts/:id/end')
  @HttpCode(HttpStatus.OK)
  endContract(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: EndRentalContractDto): Promise<PropertyDetailResponse> {
    return this.properties.endContract(user.id, id, body);
  }

  @Post('rental-contracts/:id/deposit/receive')
  @HttpCode(HttpStatus.OK)
  receiveDeposit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReceiveDepositDto): Promise<PropertyDetailResponse> {
    return this.properties.receiveDeposit(user.id, id, body);
  }

  @Post('rental-contracts/:id/deposit/return')
  @HttpCode(HttpStatus.OK)
  returnDeposit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReturnDepositDto): Promise<PropertyDetailResponse> {
    return this.properties.returnDeposit(user.id, id, body);
  }

  @Put('loans/:id/property')
  linkLoan(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: LinkLoanPropertyDto): Promise<{ loan_id: string; property_id: string | null }> {
    return this.properties.linkLoan(user.id, id, body.property_id);
  }
}
