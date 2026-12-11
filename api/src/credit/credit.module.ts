import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { CardsController } from './cards/cards.controller';
import { CardsService } from './cards/cards.service';
import { CyclesService } from './cycles/cycles.service';
import { TransactionsController } from './transactions/transactions.controller';
import { TransactionsService } from './transactions/transactions.service';
import { CashbackController } from './cashback/cashback.controller';
import { CashbackService } from './cashback/cashback.service';
import { CreditOverviewService } from './overview/credit-overview.service';
import { CreditExportService } from './export/credit-export.service';
import { AdjustmentsService } from './adjustments/adjustments.service';

// Importa AuthModule (JwtAuthGuard) y DebitModule (AccountsService para el
// pago de crédito desde débito con PF1). Exporta CyclesService para SummaryModule.
@Module({
  imports: [AuthModule, DebitModule],
  controllers: [CardsController, TransactionsController, CashbackController],
  providers: [CardsService, CyclesService, TransactionsService, CashbackService, CreditOverviewService, CreditExportService, AdjustmentsService],
  exports: [CyclesService, CardsService, CreditOverviewService, TransactionsService], // Fase 8a-1: recurrentes
})
export class CreditModule {}
