import { UseInterceptors } from '@nestjs/common';
import { BudgetCheckInterceptor } from '../../budget/budget-check.interceptor';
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
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { RejectionCodeFilter } from '../../common/rejection-code.filter';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { TransactionsService } from './transactions.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateCycleDto } from './dto/update-cycle.dto';

@UseGuards(JwtAuthGuard)
@Controller('credit/transactions')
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
    @Body() dto: CreateTransactionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.idempotency.execute(user.id, req, res, (idem) => this.transactions.create(user.id, dto, idem));
  }

  @Get()
  findMany(
    @CurrentUser() user: AuthUser,
    @Query('cardId') cardId?: string,
    @Query('cycleId') cycleId?: string,
  ) {
    return this.transactions.findMany(user.id, cardId, cycleId);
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

  // Reasignación near-cutoff a otro ciclo de la misma tarjeta.
  @Patch(':id/cycle')
  reassignCycle(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCycleDto,
  ) {
    return this.transactions.reassignCycle(user.id, id, dto);
  }
}
