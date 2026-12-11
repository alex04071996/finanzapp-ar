import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';

// Fase 6-1: global para que los controladores de crédito y débito lo inyecten.
@Global()
@Module({
  providers: [IdempotencyService],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
