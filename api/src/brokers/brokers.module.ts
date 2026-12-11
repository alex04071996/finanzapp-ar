import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DebitModule } from '../debit/debit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BrokersController } from './brokers.controller';
import { BrokersService } from './brokers.service';
import { BrokersExportService } from './brokers-export.service';
import { PriceProviderRegistry } from './prices/price-provider';
import { PriceSyncService } from './prices/price-sync.service';
import { ExpectedDividendsService } from './expected-dividends.service';

// Fase 10b — casas de bolsa, instrumentos, operaciones, dividendos y precios.
@Module({
  imports: [AuthModule, DebitModule, NotificationsModule], // 10b-1.1: alerta de fallas de precios
  controllers: [BrokersController],
  providers: [BrokersService, BrokersExportService, PriceProviderRegistry, PriceSyncService, ExpectedDividendsService],
  exports: [BrokersService, ExpectedDividendsService, PriceSyncService],
})
export class BrokersModule {}
