import { Injectable } from '@nestjs/common';
import type { ProjectionHorizon, ProjectionMonth, ProjectionPlanPriority } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { categoryText } from '../stats/stats-export.service';
import { ProjectionService } from './projection.service';

const STATUS = { covered: 'Cubierta', partial: 'Parcial', uncovered: 'Sin cubrir', no_date: 'Sin fecha (sobrante)', reached: 'Alcanzada' } as const;

// GET /api/projection/export?horizon= (Fase 8b-2): "Desglosada" (conceptos × meses),
// "General" y "Prioridad de metas".
@Injectable()
export class ProjectionExportService {
  constructor(
    private readonly projection: ProjectionService,
    private readonly config: InstanceConfigService,
  ) {}

  async export(userId: string, horizon: ProjectionHorizon): Promise<{ filename: string; buffer: Buffer }> {
    const p = await this.projection.projection(userId, horizon);
    const cfg = this.config.get();
    type Row = { concept: string; values: (string | null)[] };
    const pick = (f: (m: ProjectionMonth) => string): (string | null)[] => p.months.map(f);
    const incomeKeys = [...new Set(p.months.flatMap((m) => m.income_by_category.map((c) => c.key)))];
    const rows: Row[] = [
      ...incomeKeys.map((k) => ({
        concept: `Ingreso · ${categoryText(k)}`,
        values: pick((m) => m.income_by_category.find((c) => c.key === k)?.amount ?? '0.00'),
      })),
      { concept: 'Rendimientos', values: pick((m) => m.yields) },
      { concept: 'Gasto variable', values: pick((m) => `-${m.variable_expense}`) },
      { concept: 'Fijos y servicios', values: pick((m) => `-${m.fixed}`) },
      { concept: 'Cuotas a meses', values: pick((m) => `-${m.installments}`) },
      { concept: 'Libre', values: pick((m) => m.free) },
      { concept: 'Aportaciones a metas', values: pick((m) => `-${m.contributions}`) },
      { concept: 'Libre después de aportaciones', values: pick((m) => m.free_after) },
      { concept: 'Saldo proyectado', values: pick((m) => m.balance) },
    ];
    const desglosada = defineSheet<Row>({
      name: 'Desglosada',
      rows,
      columns: [
        { header: 'Concepto', type: 'text', width: 34, value: (r) => r.concept },
        ...p.months.map((m, k) => ({
          header: m.month,
          type: 'money' as const,
          width: 14,
          value: (r: Row) => r.values[k] ?? null,
        })),
      ],
    });
    // Gastos con signo negativo. Los meses bajo el colchón se marcan en la hoja General.
    const general = defineSheet({
      name: 'General',
      rows: p.general,
      columns: [
        { header: 'Mes', type: 'text', width: 10, value: (r) => r.month },
        { header: 'Ingresos promedio', type: 'money', width: 18, value: (r) => r.income },
        { header: 'Gasto total promedio', type: 'money', width: 20, value: (r) => r.expense },
        { header: 'Libre', type: 'money', width: 14, value: (r) => r.free },
        { header: 'Saldo proyectado', type: 'money', width: 18, value: (r) => r.balance },
        { header: 'Bajo el colchón', type: 'text', width: 15, value: (r) => (r.below_cushion ? 'Sí' : '') },
      ],
      totals: { label: `Colchón ${p.cushion} · saldo inicial ${p.starting_balance} · bases ${p.basis.months.join(', ') || 'sin meses completos'}${p.basis.complete ? '' : ' (menos de 3)'}`, columns: [] },
    });
    const prioridad = defineSheet<ProjectionPlanPriority>({
      name: 'Prioridad de metas',
      rows: p.priority.plans,
      columns: [
        { header: 'Prioridad', type: 'integer', width: 10, value: (r) => r.priority + 1 },
        { header: 'Meta', type: 'text', width: 30, value: (r) => r.name },
        { header: 'Necesita al mes', type: 'money', width: 16, value: (r) => r.needed_monthly },
        { header: 'Asignado al mes', type: 'money', width: 16, value: (r) => r.allocated_monthly },
        { header: 'Estado', type: 'text', width: 20, value: (r) => STATUS[r.status] ?? r.status },
        { header: 'Se alcanzaría en', type: 'text', width: 16, value: (r) => r.estimated_month ?? '' },
      ],
      totals: { label: `Libre mensual promedio: ${p.priority.free_monthly}`, columns: ['Asignado al mes'] },
    });
    const buffer = await buildWorkbook([desglosada, general, prioridad], { currency: cfg.currency, locale: cfg.locale });
    return { filename: `proyeccion_${horizon}m.xlsx`, buffer };
  }
}
