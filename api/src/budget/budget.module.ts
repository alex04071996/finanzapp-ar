import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StatsModule } from '../stats/stats.module';
import { BudgetController } from './budget.controller';
import { BudgetService } from './budget.service';
import { BudgetExportService } from './budget-export.service';
import { BudgetCheckInterceptor } from './budget-check.interceptor';

// Fase 8a-2 — presupuesto mensual. @Global: el interceptor de umbrales
// (BudgetCheckInterceptor) se usa en los controladores de crédito, débito,
// movimientos y recurrentes sin importar este módulo (evita ciclos).
@Global()
@Module({
  imports: [AuthModule, NotificationsModule, StatsModule],
  controllers: [BudgetController],
  providers: [BudgetService, BudgetExportService, BudgetCheckInterceptor],
  exports: [BudgetService, BudgetCheckInterceptor],
})
export class BudgetModule {}
