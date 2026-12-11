import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditModule } from '../credit/credit.module';
import { SummaryController } from './summary.controller';
import { SummaryService } from './summary.service';
import { SummarySeriesService } from './summary-series.service';

// Resumen financiero consolidado. Usa CyclesService (CreditModule) para el
// total dinámico de los ciclos abiertos.
@Module({
  imports: [AuthModule, CreditModule],
  controllers: [SummaryController],
  providers: [SummaryService, SummarySeriesService],
  exports: [SummaryService],
})
export class SummaryModule {}
