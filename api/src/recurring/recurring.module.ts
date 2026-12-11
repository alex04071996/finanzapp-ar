import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditModule } from '../credit/credit.module';
import { DebitModule } from '../debit/debit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RecurringController } from './recurring.controller';
import { RecurringOccurrencesService } from './recurring-occurrences.service';
import { RecurringTemplatesService } from './recurring-templates.service';
import { RecurringSuggestionsController } from './recurring-suggestions.controller';
import { RecurringSuggestionsService } from './recurring-suggestions.service';

// Fase 8a-1 — motor de movimientos recurrentes (genérico: rentas y préstamos lo reutilizarán).
@Module({
  imports: [AuthModule, DebitModule, CreditModule, NotificationsModule],
  controllers: [RecurringController, RecurringSuggestionsController], // Fase 12-3: + sugerencias
  providers: [RecurringTemplatesService, RecurringOccurrencesService, RecurringSuggestionsService],
  exports: [RecurringOccurrencesService, RecurringTemplatesService, RecurringSuggestionsService],
})
export class RecurringModule {}
