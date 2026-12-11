import { Global, Module } from '@nestjs/common';
import { SessionActivityService } from './session-activity.service';

// @Global: JwtAuthGuard se usa con @UseGuards en controladores de muchos
// módulos (incluido InstanceConfigModule, que no importa AuthModule). Nest
// instancia el guard en el módulo del controlador, así que su dependencia
// (SessionActivityService) debe resolverse desde cualquier módulo.
@Global()
@Module({
  providers: [SessionActivityService],
  exports: [SessionActivityService],
})
export class SessionModule {}
