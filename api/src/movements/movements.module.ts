import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MovementsController } from './movements.controller';
import { MovementsExportService } from './movements-export';
import { MovementsService } from './movements.service';
import { MovementCategoriesService } from './movement-categories.service';
import { MovementReversalService } from './movement-reversal.service';
import { CreditModule } from '../credit/credit.module';
import { DebitModule } from '../debit/debit.module';

@Module({
  imports: [AuthModule, CreditModule, DebitModule],
  controllers: [MovementsController],
  providers: [MovementsService, MovementsExportService, MovementCategoriesService, MovementReversalService],
  exports: [MovementsService],
})
export class MovementsModule {}
