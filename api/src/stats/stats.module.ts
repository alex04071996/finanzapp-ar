import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';
import { StatsExportService } from './stats-export.service';

// Fase 7a-2 — estadísticas de gasto e ingreso (definiciones en stats-sql.ts).
@Module({
  imports: [AuthModule],
  controllers: [StatsController],
  providers: [StatsService, StatsExportService],
  exports: [StatsService],
})
export class StatsModule {}
