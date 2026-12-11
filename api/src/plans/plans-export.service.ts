import { Injectable } from '@nestjs/common';
import type { Plan, PlanContribution } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { PlansService } from './plans.service';

const KIND = { saving: 'Ahorro', purchase: 'Compra' } as const;
const STATUS = { active: 'Activa', done: 'Cumplida', cancelled: 'Cancelada' } as const;
const PACE = { on_track: 'En curso', overdue: 'Atrasada', no_date: 'Sin fecha', reached: 'Alcanzada' } as const;

// GET /api/plans/export (Fase 8b-1): "Metas" (con su avance y aportación
// sugerida) y "Aportaciones" (todas, por meta).
@Injectable()
export class PlansExportService {
  constructor(
    private readonly plans: PlansService,
    private readonly config: InstanceConfigService,
  ) {}

  async export(userId: string): Promise<{ filename: string; buffer: Buffer }> {
    const { items, summary } = await this.plans.list(userId);
    const cfg = this.config.get();
    const metas = defineSheet<Plan>({
      name: 'Metas',
      rows: items,
      columns: [
        { header: 'Prioridad', type: 'integer', width: 10, value: (p) => (p.status === 'active' ? p.priority + 1 : null) },
        { header: 'Meta', type: 'text', width: 30, value: (p) => p.name },
        { header: 'Tipo', type: 'text', width: 10, value: (p) => KIND[p.kind] ?? p.kind },
        { header: 'Estado', type: 'text', width: 11, value: (p) => STATUS[p.status] ?? p.status },
        { header: 'Objetivo', type: 'money', width: 15, value: (p) => p.target_amount },
        { header: 'Apartado', type: 'money', width: 15, value: (p) => p.saved },
        { header: 'Faltante', type: 'money', width: 15, value: (p) => p.remaining },
        { header: '% avance', type: 'percent', width: 10, value: (p) => p.pct.toFixed(1) },
        { header: 'Fecha deseada', type: 'date', width: 13, value: (p) => p.target_date },
        { header: 'Ritmo', type: 'text', width: 11, value: (p) => PACE[p.suggestion.pace] ?? p.suggestion.pace },
        { header: 'Aportación sugerida al mes', type: 'money', width: 22, value: (p) => p.suggestion.monthly },
        { header: 'Por quincena', type: 'money', width: 14, value: (p) => p.suggestion.fortnightly },
        { header: 'Movimiento vinculado', type: 'text', width: 32, value: (p) => (p.movement ? `${p.movement.date} · ${p.movement.description}` : '') },
      ],
      totals: { label: `Disponible sin comprometer: ${summary.available_uncommitted} (débito ${summary.debit_balance} − apartado ${summary.reserved})`, columns: ['Apartado'] },
    });
    type Row = PlanContribution & { plan: string };
    const rows: Row[] = [];
    for (const p of items) {
      if (!p.contributions_count) continue;
      const d = await this.plans.detail(userId, p.id);
      rows.push(...d.contributions.map((c) => ({ ...c, plan: p.name })));
    }
    const aportaciones = defineSheet<Row>({
      name: 'Aportaciones',
      rows,
      columns: [
        { header: 'Meta', type: 'text', width: 30, value: (r) => r.plan },
        { header: 'Fecha', type: 'date', width: 12, value: (r) => r.date },
        { header: 'Monto', type: 'money', width: 15, value: (r) => r.amount },
        { header: 'Tipo', type: 'text', width: 12, value: (r) => (Number(r.amount) < 0 ? 'Retiro' : 'Aportación') },
        { header: 'Origen', type: 'text', width: 14, value: (r) => (r.recurring ? 'Recurrente' : 'Manual') },
        { header: 'Nota', type: 'text', width: 40, value: (r) => r.note ?? '' },
      ],
    });
    const buffer = await buildWorkbook([metas, aportaciones], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'metas.xlsx', buffer };
  }
}
