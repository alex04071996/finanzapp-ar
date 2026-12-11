import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { RecurringModule } from '../recurring/recurring.module';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';
import { LoansExportService } from './loans-export.service';
import { LoansGivenService } from './loans-given.service';

// Fase 9-1 — préstamos recibidos (amortización, pagos por recurrentes, abonos y conciliación).
// Fase 9-2 — otorgados (cobros, cancelación) y simulador de crédito.
@Module({
  imports: [AuthModule, DebitModule, RecurringModule],
  controllers: [LoansController],
  providers: [LoansService, LoansExportService, LoansGivenService],
  exports: [LoansService, LoansGivenService],
})
export class LoansModule {}
