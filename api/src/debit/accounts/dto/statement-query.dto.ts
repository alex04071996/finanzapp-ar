import { Matches } from 'class-validator';
import type { DebitStatementQuery } from '@finanzapp/contracts';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /debit/accounts/:id/statement/export?from&to (Fase 3c-3). La validez del
// calendario (p. ej. 2026-02-30) y from ≤ to se comprueban en el servicio.
export class StatementQueryDto implements DebitStatementQuery {
  @Matches(DATE_RE, { message: 'from debe ser YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_RE, { message: 'to debe ser YYYY-MM-DD' })
  to!: string;
}
