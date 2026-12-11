import { Injectable } from '@nestjs/common';
import type { BudgetCommittedItem, BudgetLine, BudgetUnlimitedLine } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { categoryText } from '../stats/stats-export.service';
import { BudgetService, monthLabel } from './budget.service';

const STATUS_TEXT: Record<BudgetLine['status'], string> = {
  none: 'Sin límite',
  ok: 'En rango',
  near: 'Cerca del límite (≥ 80 %)',
  reached: 'Al límite',
  over: 'Rebasado',
};
const keyText = (k: string) => (k === 'GLOBAL' ? 'Global (todo el gasto)' : categoryText(k));

// GET /api/budget/export?month= (Fase 8a-2): "Presupuesto" (global + categorías
// con límite + sin límite) y "Comprometido" (recurrentes pendientes del mes).
@Injectable()
export class BudgetExportService {
  constructor(
    private readonly budget: BudgetService,
    private readonly config: InstanceConfigService,
  ) {}

  async export(userId: string, month?: string): Promise<{ filename: string; buffer: Buffer }> {
    const b = await this.budget.month(userId, month);
    const cfg = this.config.get();
    type Row = { key: string; limit: string | null; source: string; spent: string; committed: string; estimated: string; available: string | null; pct: string | null; status: string };
    const fromLine = (l: BudgetLine): Row => ({
      key: keyText(l.key),
      limit: l.limit,
      source: l.limit_source === 'month' ? 'Ajuste del mes' : l.limit_source === 'base' ? 'Base' : '',
      spent: l.spent,
      committed: l.committed,
      estimated: l.committed_estimated,
      available: l.available,
      pct: l.pct_used === null ? null : l.pct_used.toFixed(1),
      status: STATUS_TEXT[l.status] ?? l.status,
    });
    const fromUnlimited = (u: BudgetUnlimitedLine): Row => ({
      key: `${categoryText(u.key)} (sin límite)`, limit: null, source: '', spent: u.spent, committed: u.committed, estimated: '0.00',
      available: null, pct: null, status: 'Cuenta para el global',
    });
    const rows = [fromLine(b.global), ...b.categories.map(fromLine), ...b.unlimited.map(fromUnlimited)];
    const sheet = defineSheet<Row>({
      name: 'Presupuesto',
      rows,
      columns: [
        { header: 'Categoría', type: 'text', width: 32, value: (r) => r.key },
        { header: 'Límite', type: 'money', width: 15, value: (r) => r.limit },
        { header: 'Origen del límite', type: 'text', width: 16, value: (r) => r.source },
        { header: 'Gastado', type: 'money', width: 15, value: (r) => r.spent },
        { header: 'Comprometido', type: 'money', width: 15, value: (r) => r.committed },
        { header: 'Comprometido estimado', type: 'money', width: 20, value: (r) => r.estimated },
        { header: 'Disponible', type: 'money', width: 15, value: (r) => r.available },
        { header: '% usado', type: 'percent', width: 10, value: (r) => r.pct },
        { header: 'Estado', type: 'text', width: 24, value: (r) => r.status },
      ],
    });
    const committed = defineSheet<BudgetCommittedItem>({
      name: 'Comprometido',
      rows: b.committed_items,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (r) => r.date },
        { header: 'Recurrente', type: 'text', width: 30, value: (r) => r.description },
        { header: 'Categoría', type: 'text', width: 24, value: (r) => categoryText(r.category ?? 'NONE') },
        { header: 'Monto', type: 'money', width: 15, value: (r) => r.amount },
        { header: 'Tipo', type: 'text', width: 28, value: (r) => (r.amount === null ? 'Variable sin historial (no suma)' : r.estimated ? 'Estimado (promedio de 6)' : 'Fijo') },
      ],
      totals: { label: `Total comprometido ${monthLabel(b.month)}`, columns: ['Monto'] },
    });
    const buffer = await buildWorkbook([sheet, committed], { currency: cfg.currency, locale: cfg.locale });
    return { filename: `presupuesto_${b.month}.xlsx`, buffer };
  }
}
