import { Injectable } from '@nestjs/common';
import type { Loan, LoanGiven, LoanPaymentRecord, LoanScheduleRow } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { slug } from '../export/xlsx-response';
import { LoansService } from './loans.service';
import { LoansGivenService } from './loans-given.service';

// GET /api/loans/:id/export (Fase 9-1): "Tabla" (amortización, pagado/pendiente)
// y "Pagos" (lo realmente pagado con su desglose).
const KIND: Record<string, string> = { personal: 'Personal', auto: 'Automotriz', mortgage: 'Hipotecario', payroll: 'De nómina', informal: 'Informal' };
const GIVEN_STATUS: Record<string, string> = { active: 'Activo', collected: 'Cobrado', cancelled: 'Cancelado' };

@Injectable()
export class LoansExportService {
  constructor(
    private readonly loans: LoansService,
    private readonly config: InstanceConfigService,
    private readonly given: LoansGivenService,
  ) {}

  /** GET /api/loans/export (Fase 9-2): la lista completa — "Recibidos" y "Otorgados" con su estado. */
  async exportList(userId: string): Promise<{ filename: string; buffer: Buffer }> {
    const [received, given] = await Promise.all([this.loans.list(userId), this.given.list(userId)]);
    const cfg = this.config.get();
    const recibidos = defineSheet<Loan>({
      name: 'Recibidos',
      rows: received.items,
      columns: [
        { header: 'Acreedor', type: 'text', width: 24, value: (l) => l.lender },
        { header: 'Tipo', type: 'text', width: 13, value: (l) => KIND[l.kind] ?? l.kind },
        { header: 'Monto', type: 'money', width: 14, value: (l) => l.principal },
        { header: 'Tasa anual', type: 'percent', width: 11, value: (l) => l.annual_rate },
        { header: 'Frecuencia', type: 'text', width: 11, value: (l) => (l.frequency === 'monthly' ? 'Mensual' : 'Quincenal') },
        { header: 'Cuota vigente', type: 'money', width: 14, value: (l) => l.current_payment },
        { header: 'Pagos', type: 'text', width: 9, value: (l) => `${l.payments_made}/${l.payments_made + l.payments_left}` },
        { header: 'Pendiente', type: 'money', width: 14, value: (l) => l.outstanding },
        { header: 'Interés + IVA pagado', type: 'money', width: 16, value: (l) => (Number(l.paid_interest) + Number(l.paid_vat)).toFixed(2) },
        { header: 'Próximo pago', type: 'date', width: 12, value: (l) => l.next_due },
        { header: 'Estado', type: 'text', width: 11, value: (l) => (l.status === 'active' ? 'Activo' : 'Liquidado') },
      ],
      totals: { label: 'Total', columns: ['Monto', 'Pendiente', 'Interés + IVA pagado'] },
    });
    const otorgados = defineSheet<LoanGiven>({
      name: 'Otorgados',
      rows: given.items,
      columns: [
        { header: 'Deudor', type: 'text', width: 24, value: (l) => l.borrower },
        { header: 'Fecha', type: 'date', width: 12, value: (l) => l.date },
        { header: 'Monto', type: 'money', width: 14, value: (l) => l.principal },
        { header: 'Cobrado', type: 'money', width: 14, value: (l) => l.collected },
        { header: 'Por cobrar', type: 'money', width: 14, value: (l) => l.outstanding },
        { header: 'No recuperado', type: 'money', width: 14, value: (l) => l.written_off ?? '0.00' },
        { header: 'Cuenta', type: 'text', width: 16, value: (l) => l.account.name },
        { header: 'Estado', type: 'text', width: 11, value: (l) => GIVEN_STATUS[l.status] ?? l.status },
        { header: 'Nota', type: 'text', width: 28, value: (l) => l.note ?? '' },
      ],
      totals: { label: 'Total', columns: ['Monto', 'Cobrado', 'Por cobrar', 'No recuperado'] },
    });
    const buffer = await buildWorkbook([recibidos, otorgados], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'prestamos.xlsx', buffer };
  }

  async export(userId: string, id: string): Promise<{ filename: string; buffer: Buffer }> {
    const l = await this.loans.detail(userId, id);
    const cfg = this.config.get();
    const tabla = defineSheet<LoanScheduleRow>({
      name: 'Tabla',
      rows: l.schedule,
      columns: [
        { header: 'Pago', type: 'integer', width: 7, value: (r) => r.number },
        { header: 'Fecha', type: 'date', width: 12, value: (r) => r.due_date },
        { header: 'Cuota', type: 'money', width: 14, value: (r) => r.payment },
        { header: 'Capital', type: 'money', width: 14, value: (r) => r.principal },
        { header: 'Interés', type: 'money', width: 13, value: (r) => r.interest },
        { header: 'IVA', type: 'money', width: 11, value: (r) => r.vat },
        { header: 'Saldo', type: 'money', width: 15, value: (r) => r.balance },
        { header: 'Estado', type: 'text', width: 11, value: (r) => (r.paid ? 'Pagado' : 'Pendiente') },
      ],
      totals: { label: `${l.lender} · ${l.annual_rate} % anual · saldo pendiente ${l.outstanding}`, columns: ['Cuota', 'Capital', 'Interés', 'IVA'] },
    });
    const pagos = defineSheet<LoanPaymentRecord>({
      name: 'Pagos',
      rows: l.payments,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (r) => r.date },
        { header: 'Pago', type: 'integer', width: 7, value: (r) => r.number },
        { header: 'Monto', type: 'money', width: 14, value: (r) => r.amount },
        { header: 'Capital', type: 'money', width: 14, value: (r) => r.principal },
        { header: 'Interés', type: 'money', width: 13, value: (r) => r.interest },
        { header: 'IVA', type: 'money', width: 11, value: (r) => r.vat },
      ],
      totals: { label: 'Total pagado', columns: ['Monto', 'Capital', 'Interés', 'IVA'] },
    });
    const buffer = await buildWorkbook([tabla, pagos], { currency: cfg.currency, locale: cfg.locale });
    return { filename: `prestamo_${slug(l.lender, 'prestamo')}.xlsx`, buffer };
  }
}
