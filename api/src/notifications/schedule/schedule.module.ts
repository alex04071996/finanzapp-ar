import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CreditModule } from '../../credit/credit.module';
import { RecurringModule } from '../../recurring/recurring.module';
import { BrokersModule } from '../../brokers/brokers.module';
import { JobsModule } from '../../jobs/jobs.module';
import { ScheduleController } from './schedule.controller';
import { ScheduleService } from './schedule.service';

// Módulo aparte (no dentro de NotificationsModule) para no crear un ciclo de
// imports: CreditModule → DebitModule, y AuthModule ↔ NotificationsModule.
@Module({
  imports: [AuthModule, CreditModule, RecurringModule, BrokersModule, JobsModule], // 8a-1: recurrentes; 10b-1: dividendos esperados; 11-1: cobros esperados
  controllers: [ScheduleController],
  providers: [ScheduleService],
})
export class NotificationScheduleModule {}
