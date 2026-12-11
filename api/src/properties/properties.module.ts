import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { RecurringModule } from '../recurring/recurring.module';
import { PropertiesController } from './properties.controller';
import { PropertiesService } from './properties.service';
import { PropertiesExportService } from './properties-export.service';

// Fase 10a-2 — inmuebles, avalúos, contratos de renta y depósitos en garantía.
@Module({
  imports: [AuthModule, DebitModule, RecurringModule],
  controllers: [PropertiesController],
  providers: [PropertiesService, PropertiesExportService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
