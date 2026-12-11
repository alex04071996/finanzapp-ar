import { InvestmentsModule } from '../investments/investments.module';
import { RecurringModule } from '../recurring/recurring.module';
import { BrokersModule } from '../brokers/brokers.module';
import { JobsModule } from '../jobs/jobs.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditModule } from '../credit/credit.module';
import { DebitModule } from '../debit/debit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SnapshotsModule } from '../snapshots/snapshots.module';
import { TasksService } from './tasks.service';
import { TriggerController } from './trigger.controller';

// Scheduler de tareas automáticas. Usa AccountsService (DebitModule),
// CyclesService (CreditModule, para el auto-cierre de ciclos) y
// NotificationsService (NotificationsModule). El TriggerController expone
// disparo manual SOLO para desarrollo.
@Module({
  imports: [
    AuthModule,
    CreditModule,
    DebitModule,
    NotificationsModule,
    SnapshotsModule,
    RecurringModule, // Fase 8a-1
    InvestmentsModule, // Fase 10a-1
    BrokersModule, // Fase 10b-1: alertas de dividendos esperados y disparo manual de precios (dev)
    JobsModule, // Fase 11-1: cobros esperados de trabajos
  ],
  controllers: [TriggerController],
  providers: [TasksService],
})
export class SchedulerModule {}
