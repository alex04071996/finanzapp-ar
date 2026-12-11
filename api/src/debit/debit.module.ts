import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccountsController } from './accounts/accounts.controller';
import { AccountsService } from './accounts/accounts.service';
import { TransactionsController } from './transactions/transactions.controller';
import { TransactionsService } from './transactions/transactions.service';
import { PeriodsController } from './periods/periods.controller';
import { PeriodsService } from './periods/periods.service';
import { DebitOverviewService } from './overview/debit-overview.service';
import { DebitExportService } from './statement/debit-export.service';

// Módulo de débito. AccountsService se exporta para que el scheduler (F5)
// pueda invocar calculateAndApplyInterest.
@Module({
  imports: [AuthModule],
  controllers: [AccountsController, TransactionsController, PeriodsController],
  providers: [AccountsService, TransactionsService, PeriodsService, DebitOverviewService, DebitExportService],
  exports: [AccountsService, DebitOverviewService, TransactionsService], // Fase 8a-1: TransactionsService para recurrentes
})
export class DebitModule {}
