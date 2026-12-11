import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { SessionModule } from './auth/session/session.module';
import { UsersModule } from './users/users.module';
import { CreditModule } from './credit/credit.module';
import { DebitModule } from './debit/debit.module';
import { NotificationsModule } from './notifications/notifications.module';
import { NotificationScheduleModule } from './notifications/schedule/schedule.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { SummaryModule } from './summary/summary.module';
import { MovementsModule } from './movements/movements.module';
import { StatsModule } from './stats/stats.module';
import { RecurringModule } from './recurring/recurring.module';
import { InstanceConfigModule } from './instance-config/instance-config.module';

import { IdempotencyModule } from './common/idempotency/idempotency.module';
import { SyncModule } from './sync/sync.module';
import { ClientErrorsModule } from './client-errors/client-errors.module';
import { BudgetModule } from './budget/budget.module';
import { PlansModule } from './plans/plans.module';
import { ProjectionModule } from './projection/projection.module';
import { LoansModule } from './loans/loans.module';
import { InvestmentsModule } from './investments/investments.module';
import { PropertiesModule } from './properties/properties.module';
import { BrokersModule } from './brokers/brokers.module';
import { JobsModule } from './jobs/jobs.module';
import { PreferencesModule } from './preferences/preferences.module';
import { SetupModule } from './setup/setup.module';
@Module({
  imports: [
    // Carga .env y expone las variables (DATABASE_URL, JWT_SECRET, etc.)
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // Bus de eventos para comunicar cambios de config (timezone) al scheduler
    // sin crear dependencia circular InstanceConfig ⇄ Scheduler (v1.2-B).
    EventEmitterModule.forRoot(),
    PrismaModule,
    InstanceConfigModule,
    // Global (Fase 3a): SessionActivityService para JwtAuthGuard en cualquier módulo.
    SessionModule,
    AuthModule,
    UsersModule,
    CreditModule,
    DebitModule,
    NotificationsModule,
    NotificationScheduleModule,
    SchedulerModule,
    SummaryModule,
    MovementsModule,
    PreferencesModule, // Fase 12-2
    SetupModule, // Fase 13-1: modo instalación
    StatsModule,
    RecurringModule,
    ClientErrorsModule,
    BudgetModule,
    PlansModule,
    ProjectionModule,
    LoansModule,
    InvestmentsModule, // Fase 10a-1
    PropertiesModule,
    BrokersModule, // Fase 10b // Fase 10a-2
    JobsModule, // Fase 11-1
    // Fase 6-1: idempotencia (global) y paquete de sincronización del móvil.
    IdempotencyModule,
    SyncModule,
  ],
})
export class AppModule {}
