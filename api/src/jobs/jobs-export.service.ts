import { Injectable } from '@nestjs/common';
import type { Job, JobCost, JobPayment } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { CATEGORY_LABELS, INCOME_CATEGORY_LABELS, JOB_KIND_LABELS, JOB_STATUS_LABELS } from '../common/category-labels';
import { JobsService, type JobFilters } from './jobs.service';

// GET /api/jobs/export (Fase 11-1): "Trabajos" (acordado, cobrado, por cobrar, ingreso,
// IVA neto por pagar como dato, costos y ganancia), "Cobros" (con su desglose) y
// "Costos" (gastos y compras ligados). Fase 11-2: columnas Tipo y Origen; respeta
// los filtros de tipo y origen de la lista (sin filtros: todos).
type PaymentRow = JobPayment & { job: string; kind: Job['kind'] };
type CostRow = JobCost & { job: string; kind: Job['kind'] };
const kindLabel = (k: Job['kind']) => JOB_KIND_LABELS[k] ?? k;

@Injectable()
export class JobsExportService {
  constructor(
    private readonly jobs: JobsService,
    private readonly config: InstanceConfigService,
  ) {}

  async exportAll(userId: string, filters: JobFilters = {}, now: Date = new Date()): Promise<{ filename: string; buffer: Buffer }> {
    const list = await this.jobs.list(userId, 'all', now, undefined, filters);
    const payments: PaymentRow[] = [];
    const costs: CostRow[] = [];
    for (const j of list.items) {
      const d = await this.jobs.detail(userId, j.id, now);
      payments.push(...d.payments.map((p) => ({ ...p, job: j.description, kind: j.kind })));
      costs.push(...d.cost_items.map((c) => ({ ...c, job: j.description, kind: j.kind })));
    }
    const cfg = this.config.get();
    const trabajos = defineSheet<Job>({
      name: 'Trabajos',
      rows: list.items,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (j) => j.date },
        { header: 'Trabajo', type: 'text', width: 30, value: (j) => j.description },
        { header: 'Tipo', type: 'text', width: 10, value: (j) => kindLabel(j.kind) },
        { header: 'Origen', type: 'text', width: 18, value: (j) => j.origin ?? '' },
        { header: 'Cliente', type: 'text', width: 20, value: (j) => j.client?.name ?? '' },
        { header: 'Fuente', type: 'text', width: 20, value: (j) => INCOME_CATEGORY_LABELS[j.income_category] ?? j.income_category },
        { header: 'Factura', type: 'text', width: 9, value: (j) => (j.invoiced ? 'Sí' : 'No') },
        { header: 'Acordado', type: 'money', width: 14, value: (j) => j.agreed_amount },
        { header: 'Cubierto', type: 'money', width: 14, value: (j) => j.covered },
        { header: 'Por cobrar', type: 'money', width: 14, value: (j) => j.receivable },
        { header: 'No recuperado', type: 'money', width: 14, value: (j) => j.written_off ?? '0.00' },
        { header: 'Recibido (neto)', type: 'money', width: 14, value: (j) => j.received },
        { header: 'Devuelto', type: 'money', width: 13, value: (j) => j.refunded ?? '0.00' }, // Fase 12-1
        { header: 'Ingreso', type: 'money', width: 14, value: (j) => j.income },
        { header: 'IVA neto por pagar', type: 'money', width: 15, value: (j) => j.vat_payable },
        { header: 'Costos', type: 'money', width: 13, value: (j) => j.costs },
        { header: 'Ganancia neta', type: 'money', width: 14, value: (j) => j.net_profit },
        { header: 'Estado', type: 'text', width: 11, value: (j) => (j.refund_state === 'full' ? (j.kind === 'item' ? 'Devuelta' : 'Devuelto') : (JOB_STATUS_LABELS[j.status] ?? j.status)) },
        { header: 'Nota', type: 'text', width: 28, value: (j) => j.note ?? '' },
      ],
      totals: { label: 'Total', columns: ['Acordado', 'Cubierto', 'Por cobrar', 'No recuperado', 'Recibido (neto)', 'Devuelto', 'Ingreso', 'IVA neto por pagar', 'Costos', 'Ganancia neta'] },
    });
    const cobros = defineSheet<PaymentRow>({
      name: 'Cobros',
      rows: payments,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (p) => p.date },
        { header: 'Trabajo', type: 'text', width: 30, value: (p) => p.job },
        { header: 'Tipo', type: 'text', width: 10, value: (p) => kindLabel(p.kind) },
        { header: 'Cuenta', type: 'text', width: 18, value: (p) => p.account.name },
        { header: 'Neto recibido', type: 'money', width: 14, value: (p) => p.net_amount },
        { header: 'Subtotal', type: 'money', width: 13, value: (p) => p.breakdown?.subtotal ?? null },
        { header: 'IVA trasladado', type: 'money', width: 13, value: (p) => p.breakdown?.vat ?? null },
        { header: 'Ret. ISR', type: 'money', width: 12, value: (p) => p.breakdown?.isr_withheld ?? null },
        { header: 'Ret. IVA', type: 'money', width: 12, value: (p) => p.breakdown?.vat_withheld ?? null },
        { header: 'IVA neto por pagar', type: 'money', width: 15, value: (p) => p.vat_payable },
        { header: 'Ingreso', type: 'money', width: 14, value: (p) => p.income },
      ],
      totals: { label: 'Total', columns: ['Neto recibido', 'IVA neto por pagar', 'Ingreso'] },
    });
    const costos = defineSheet<CostRow>({
      name: 'Costos',
      rows: costs,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (c) => c.date },
        { header: 'Trabajo', type: 'text', width: 30, value: (c) => c.job },
        { header: 'Tipo', type: 'text', width: 10, value: (c) => kindLabel(c.kind) },
        { header: 'Descripción', type: 'text', width: 30, value: (c) => c.description },
        { header: 'Cuenta o tarjeta', type: 'text', width: 18, value: (c) => c.account.name },
        { header: 'Categoría', type: 'text', width: 20, value: (c) => (c.category ? (CATEGORY_LABELS[c.category as keyof typeof CATEGORY_LABELS] ?? c.category) : 'Sin categoría') },
        { header: 'Monto', type: 'money', width: 14, value: (c) => c.amount },
      ],
      totals: { label: 'Total', columns: ['Monto'] },
    });
    const buffer = await buildWorkbook([trabajos, cobros, costos], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'ingresos_extra.xlsx', buffer };
  }
}
