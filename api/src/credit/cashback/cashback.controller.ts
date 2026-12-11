import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { CashbackService } from './cashback.service';
import { ReconcileCashbackDto } from './dto/reconcile-cashback.dto';

@UseGuards(JwtAuthGuard)
@Controller('credit/cards')
export class CashbackController {
  constructor(private readonly cashback: CashbackService) {}

  @Get(':id/cashback')
  getCashback(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cashback.getCashback(user.id, id);
  }

  @Post(':id/cashback/redeem')
  redeem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cashback.redeem(user.id, id);
  }

  @Post(':id/cashback/reconcile')
  reconcile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReconcileCashbackDto,
  ) {
    return this.cashback.reconcile(user.id, id, dto);
  }
}
