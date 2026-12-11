import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { JobsExportService } from './jobs-export.service';

// Fase 11-1 — ingresos extra: clientes, trabajos, cobros y costos ligados.
@Module({
  imports: [AuthModule, DebitModule],
  controllers: [JobsController],
  providers: [JobsService, JobsExportService],
  exports: [JobsService],
})
export class JobsModule {}
