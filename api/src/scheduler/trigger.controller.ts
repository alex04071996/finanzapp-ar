import { Controller, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DevOnlyGuard } from '../common/guards/dev-only.guard';
import { TasksService } from './tasks.service';
import { SnapshotsService } from '../snapshots/snapshots.service';
import { PriceSyncService } from '../brokers/prices/price-sync.service';

// ⚠️ SOLO DESARROLLO: disparo manual de los cron jobs.
// DevOnlyGuard devuelve 403 en producción (NODE_ENV=production); los cron
// reales llaman a TasksService directamente, no por HTTP, así que no se afectan.
@UseGuards(JwtAuthGuard, DevOnlyGuard)
@Controller('notifications/trigger')
export class TriggerController {
  constructor(
    private readonly tasks: TasksService,
    private readonly snapshots: SnapshotsService,
    private readonly prices: PriceSyncService, // Fase 10b-1
  ) {}

  @Post('interests')
  interests() {
    return this.tasks.applyDailyInterests();
  }

  @Post('reminders')
  reminders() {
    return this.tasks.handleDailyReminders();
  }

  @Post('cycle-rollover')
  cycleRollover() {
    return this.tasks.autoCycleRollover();
  }

  // Fase 3b: fuera de la ventana de 00:01 el cierre de ayer se RECONSTRUYE
  // (source=late), igual que el catch-up.
  @Post('daily-snapshots')
  dailySnapshotsTrigger() {
    return this.snapshots.captureDailySnapshots();
  }

  @Post('snapshots')
  snapshotsTrigger() {
    return this.snapshots.captureMonthlySnapshots();
  }

  // Fase 10b-1: job de precios (L–V 17:30) a mano. Con el proveedor "manual" no
  // hace llamadas externas (responde null).
  @Post('prices')
  async pricesTrigger() {
    return { result: await this.prices.run() };
  }
}
