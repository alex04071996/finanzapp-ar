import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { PlansExportService } from './plans-export.service';

// Fase 8b-1 — metas de ahorro y compras planificadas (apartados virtuales).
@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [PlansController],
  providers: [PlansService, PlansExportService],
  exports: [PlansService],
})
export class PlansModule {}
