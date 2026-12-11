import { Module } from '@nestjs/common';
import { SummaryModule } from '../summary/summary.module';
import { SnapshotsService } from './snapshots.service';

// Snapshots mensuales de patrimonio (Fix P1). Reutiliza SummaryService
// (SummaryModule) para net_position/deuda_total_credito al capturar.
@Module({
  imports: [SummaryModule],
  providers: [SnapshotsService],
  exports: [SnapshotsService],
})
export class SnapshotsModule {}
