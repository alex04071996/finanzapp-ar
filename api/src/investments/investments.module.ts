import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { InvestmentsController } from './investments.controller';
import { InvestmentsService } from './investments.service';
import { InvestmentsExportService } from './investments-export.service';

// Fase 10a-1 — inversiones a plazo y tasas de ISR por ejercicio.
@Module({
  imports: [AuthModule, DebitModule],
  controllers: [InvestmentsController],
  providers: [InvestmentsService, InvestmentsExportService],
  exports: [InvestmentsService],
})
export class InvestmentsModule {}
