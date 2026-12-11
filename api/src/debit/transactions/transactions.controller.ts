import { UseInterceptors } from '@nestjs/common';
import { BudgetCheckInterceptor } from '../../budget/budget-check.interceptor';
import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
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
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../../common/rejection-code.filter';
import { ParseLimitPipe } from '../../common/parse-limit.pipe';
import { DebitTxType } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { TransactionsService } from './transactions.service';
import { CreateDebitTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

@UseGuards(JwtAuthGuard)
@Controller('debit/transactions')
export class TransactionsController {
  constructor(
    private readonly transactions: TransactionsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // Fase 6-1: Idempotency-Key opcional + rechazos con código.
  @Post()
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  @UseFilters(RejectionCodeFilter)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDebitTransactionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.idempotency.execute(user.id, req, res, (idem) => this.transactions.create(user.id, dto, idem));
  }

  @Get()
  findMany(
    @CurrentUser() user: AuthUser,
    @Query('accountId') accountId: string,
    @Query('limit', new DefaultValuePipe(50), new ParseLimitPipe()) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('type', new ParseEnumPipe(DebitTxType, { optional: true }))
    type?: DebitTxType,
  ) {
    return this.transactions.findMany(user.id, accountId, {
      dateFrom,
      dateTo,
      type,
      limit,
      offset,
    });
  }

  @Patch(':id')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionDto,
  ) {
    return this.transactions.update(user.id, id, dto);
  }

  @Delete(':id')
  @UseInterceptors(BudgetCheckInterceptor) // Fase 8a-2: umbrales del presupuesto
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transactions.remove(user.id, id);
  }
}
