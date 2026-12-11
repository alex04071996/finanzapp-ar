import { Injectable } from '@nestjs/common';
import type { TermInvestment } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { TERM_STATUS_LABELS, TERM_TYPE_LABELS } from '../common/category-labels';
import { InvestmentsService } from './investments.service';

// GET /api/investments/export (Fase 10a-1): la lista completa (activas e históricas).
// Los estimados son a la fecha de la descarga; en las cerradas manda lo recibido.
@Injectable()
export class InvestmentsExportService {
  constructor(
    private readonly investments: InvestmentsService,
    private readonly config: InstanceConfigService,
  ) {}

  async exportList(userId: string): Promise<{ filename: string; buffer: Buffer }> {
    const list = await this.investments.list(userId, 'all');
    const cfg = this.config.get();
    const sheet = defineSheet<TermInvestment>({
      name: 'Inversiones',
      rows: list.items,
      columns: [
        { header: 'Institución', type: 'text', width: 22, value: (i) => i.institution },
        { header: 'Nombre', type: 'text', width: 18, value: (i) => i.name ?? '' },
        { header: 'Tipo', type: 'text', width: 18, value: (i) => TERM_TYPE_LABELS[i.type] ?? i.type },
        { header: 'Monto invertido', type: 'money', width: 15, value: (i) => i.amount },
        { header: 'Títulos', type: 'integer', width: 9, value: (i) => i.titles },
        { header: 'Tasa anual', type: 'percent', width: 11, value: (i) => i.annual_rate },
        { header: 'Base', type: 'integer', width: 7, value: (i) => i.day_basis },
        { header: 'Inicio', type: 'date', width: 12, value: (i) => i.start_date },
        { header: 'Vencimiento', type: 'date', width: 12, value: (i) => i.maturity_date },
        { header: 'Interés bruto (est.)', type: 'money', width: 16, value: (i) => i.estimate.gross_interest },
        { header: 'ISR (est.)', type: 'money', width: 12, value: (i) => i.estimate.isr },
        { header: 'Neto esperado (est.)', type: 'money', width: 16, value: (i) => i.estimate.net_interest },
        { header: 'Estado', type: 'text', width: 11, value: (i) => (i.overdue ? 'Por registrar' : (TERM_STATUS_LABELS[i.status] ?? i.status)) },
        { header: 'Cierre', type: 'date', width: 12, value: (i) => i.closed_at },
        { header: 'Recibido', type: 'money', width: 14, value: (i) => i.received_amount },
        { header: 'Resultado', type: 'money', width: 13, value: (i) => i.result },
        { header: 'Cuenta', type: 'text', width: 16, value: (i) => i.source_account.name },
        { header: 'Nota', type: 'text', width: 28, value: (i) => i.note ?? '' },
      ],
      totals: { label: 'Total', columns: ['Monto invertido', 'Neto esperado (est.)', 'Recibido', 'Resultado'] },
    });
    const buffer = await buildWorkbook([sheet], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'inversiones.xlsx', buffer };
  }
}
