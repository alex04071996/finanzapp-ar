import { Injectable } from '@nestjs/common';
import type { StatsCategoryRow, StatsExpenseKey, StatsTrendPoint } from '@finanzapp/contracts';
import { CATEGORY_LABELS, UNCATEGORIZED_LABEL } from '../common/category-labels';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { StatsService } from './stats.service';

export const categoryText = (k: StatsExpenseKey | 'OTHER' | string): string =>
  k === 'NONE' ? UNCATEGORIZED_LABEL : k === 'OTHER' ? 'Otras' : ((CATEGORY_LABELS as Record<string, string>)[k] ?? k);

// GET /api/stats/export?month= (Fase 7a-2): "Mes" (categorías y variaciones),
// "Tendencia" (12 meses hasta ese mes, con las 5 categorías principales + Otras)
// y "Calidad" (sin categoría, huecos conocidos, gasto no registrado del corte).
@Injectable()
export class StatsExportService {
  constructor(
    private readonly stats: StatsService,
    private readonly config: InstanceConfigService,
  ) {}

  async export(userId: string, monthParam?: string): Promise<{ filename: string; buffer: Buffer }> {
    const m = await this.stats.month(userId, monthParam);
    const t = await this.stats.trend(userId, m.month, 12);
    const cfg = this.config.get();

    const mes = defineSheet<StatsCategoryRow>({
      name: 'Mes',
      rows: m.categories,
      columns: [
        { header: 'Categoría', type: 'text', width: 26, value: (r) => categoryText(r.category) },
        { header: 'Monto', type: 'money', width: 15, value: (r) => r.amount },
        { header: '% del gasto', type: 'percent', width: 12, value: (r) => r.share },
        { header: 'Mes anterior', type: 'money', width: 15, value: (r) => r.prev.amount },
        { header: 'Variación vs mes anterior', type: 'money', width: 22, value: (r) => r.prev.delta },
        { header: '% vs mes anterior', type: 'percent', width: 17, value: (r) => r.prev.delta_pct },
        { header: `Promedio ${m.expense_avg3.months} meses previos`, type: 'money', width: 22, value: (r) => r.avg3.amount },
        { header: 'Variación vs promedio', type: 'money', width: 20, value: (r) => r.avg3.delta },
        { header: '% vs promedio', type: 'percent', width: 14, value: (r) => r.avg3.delta_pct },
      ],
      totals: { label: `Total ${m.month}${m.is_partial ? ' (en curso)' : ''}`, columns: ['Monto', 'Mes anterior'] },
    });

    type TRow = StatsTrendPoint & { cats: string[] };
    const rows: TRow[] = t.points.map((p, i) => ({ ...p, cats: t.by_category.map((s) => s.values[i] ?? '0.00') }));
    const tendencia = defineSheet<TRow>({
      name: 'Tendencia',
      rows,
      columns: [
        { header: 'Mes', type: 'text', width: 12, value: (r) => (r.is_partial ? `${r.month} (en curso)` : r.month) },
        { header: 'Gasto', type: 'money', width: 14, value: (r) => r.expense },
        { header: 'Ingresos', type: 'money', width: 14, value: (r) => r.income },
        { header: 'Ahorro', type: 'money', width: 14, value: (r) => r.savings },
        { header: 'Gasto con crédito', type: 'money', width: 17, value: (r) => r.credit_expense },
        { header: 'Gasto con débito', type: 'money', width: 16, value: (r) => r.debit_expense },
        { header: 'Cashback generado', type: 'money', width: 17, value: (r) => r.cashback },
        ...t.by_category.map((s, i) => ({
          header: categoryText(s.key),
          type: 'money' as const,
          width: 18,
          value: (r: TRow) => r.cats[i],
        })),
        { header: '% sin categoría', type: 'percent', width: 15, value: (r) => r.uncategorized_share },
      ],
      totals: { label: 'Total', columns: ['Gasto', 'Ingresos', 'Ahorro', 'Gasto con crédito', 'Gasto con débito', 'Cashback generado'] },
    });

    type QRow = { concepto: string; detalle: string };
    const quality: QRow[] = [
      { concepto: 'Mes analizado', detalle: m.is_partial ? `${m.month} (en curso: datos hasta hoy)` : m.month },
      { concepto: 'Gasto sin categoría', detalle: `${m.quality.uncategorized_amount} (${m.quality.uncategorized_share} % del gasto)` },
      { concepto: 'Gasto no registrado (corte mensual)', detalle: m.quality.unregistered_expense },
      ...t.gaps.map((g) => ({ concepto: `Hueco conocido ${g.from} a ${g.to}`, detalle: g.message })),
      {
        concepto: 'Definiciones',
        detalle:
          'Gasto = compras con tarjeta (monto total en su mes) + gastos de débito + ajustes con el banco por interés, comisión o IVA. Ingreso = depósitos + rendimientos. No cuentan pagos de tarjeta ni traspasos.',
      },
    ];
    const calidad = defineSheet<QRow>({
      name: 'Calidad',
      rows: quality,
      columns: [
        { header: 'Concepto', type: 'text', width: 36, value: (r) => r.concepto },
        { header: 'Detalle', type: 'text', width: 110, value: (r) => r.detalle },
      ],
    });

    const buffer = await buildWorkbook([mes, tendencia, calidad], { currency: cfg.currency, locale: cfg.locale });
    return { filename: `estadisticas_${m.month}.xlsx`, buffer };
  }
}
