import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditModule } from '../credit/credit.module';
import { DebitModule } from '../debit/debit.module';
import { MovementsModule } from '../movements/movements.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SummaryModule } from '../summary/summary.module';
import { RecurringModule } from '../recurring/recurring.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectionModule } from '../projection/projection.module';
import { LoansModule } from '../loans/loans.module';
import { InvestmentsModule } from '../investments/investments.module';
import { PropertiesModule } from '../properties/properties.module';
import { BrokersModule } from '../brokers/brokers.module';
import { JobsModule } from '../jobs/jobs.module';
import { PreferencesModule } from '../preferences/preferences.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

// Fase 6-1: paquete de sincronización del móvil.
@Module({
  imports: [AuthModule, CreditModule, DebitModule, MovementsModule, SummaryModule, NotificationsModule, RecurringModule, PlansModule, ProjectionModule, LoansModule, InvestmentsModule, PropertiesModule, BrokersModule, JobsModule, PreferencesModule],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
