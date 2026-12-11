import { Global, Module } from '@nestjs/common';
import { InstanceConfigService } from './instance-config.service';
import { InstanceConfigController } from './instance-config.controller';
import { HealthService } from './health.service';

// @Global: cualquier módulo puede inyectar InstanceConfigService sin importarlo.
@Global()
@Module({
  controllers: [InstanceConfigController],
  providers: [InstanceConfigService, HealthService],
  exports: [InstanceConfigService],
})
export class InstanceConfigModule {}
