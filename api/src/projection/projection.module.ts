import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StatsModule } from '../stats/stats.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectionController } from './projection.controller';
import { ProjectionService } from './projection.service';
import { ProjectionExportService } from './projection-export.service';

// Fase 8b-2 — proyección de flujo, prioridad de metas y simulador.
@Module({
  imports: [AuthModule, StatsModule, PlansModule],
  controllers: [ProjectionController],
  providers: [ProjectionService, ProjectionExportService],
  exports: [ProjectionService],
})
export class ProjectionModule {}
