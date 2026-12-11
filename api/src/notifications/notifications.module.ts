import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

// Módulo de notificaciones: centro de alertas (Fase 5: sin ntfy).
// forwardRef: AuthModule también importa este módulo (aviso de seguridad en
// login), por lo que ambos se referencian mutuamente.
@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
