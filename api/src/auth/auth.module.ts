import { forwardRef, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { UsersModule } from '../users/users.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { InvitationController } from './invitation.controller';
import { InvitationService } from './invitation.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@Module({
  imports: [
    UsersModule,
    // forwardRef: NotificationsModule importa AuthModule (JwtAuthGuard) y
    // AuthService inyecta NotificationsService (aviso de seguridad en login).
    forwardRef(() => NotificationsModule),
    PassportModule,
    // ThrottlerModule disponible para el guard de /login (no es APP_GUARD,
    // así que no se aplica globalmente).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
      }),
    }),
  ],
  controllers: [AuthController, InvitationController],
  providers: [AuthService, InvitationService, JwtStrategy, JwtAuthGuard],
  // Exportados para que credit/debit/etc. protejan sus rutas.
  exports: [JwtAuthGuard, JwtModule, PassportModule],
})
export class AuthModule {}
