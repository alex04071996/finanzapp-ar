import { Module } from '@nestjs/common';
import { UsersService } from './users.service';

// Módulo de usuarios. Exporta UsersService para que AuthModule (y el seed)
// puedan reutilizarlo.
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
