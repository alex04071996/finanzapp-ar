import { Injectable } from '@nestjs/common';
import type { Property, PropertyRentItem, PropertyValuation } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS, VALUATION_SOURCE_LABELS } from '../common/category-labels';
import { PropertiesService } from './properties.service';

// GET /api/properties/export (Fase 10a-2): inmuebles, sus avalúos y sus rentas.
const RENT_STATUS: Record<string, string> = { por_confirmar: 'Por confirmar', confirmada: 'Cobrada', omitida: 'Omitida' };

@Injectable()
export class PropertiesExportService {
  constructor(
    private readonly properties: PropertiesService,
    private readonly config: InstanceConfigService,
  ) {}

  async exportAll(userId: string): Promise<{ filename: string; buffer: Buffer }> {
    const { list, details } = await this.properties.syncSection(userId);
    const cfg = this.config.get();
    const nameOf = new Map(list.items.map((p) => [p.id, p.name]));
    const valuations = list.items.flatMap((p) => (details[p.id]?.valuations ?? []).map((v) => ({ ...v, property: p.name })));
    const rents = list.items.flatMap((p) => {
      const d = details[p.id];
      const tenantOf = new Map((d?.contracts ?? []).map((c) => [c.id, c.tenant]));
      return (d?.rents ?? []).map((r) => ({ ...r, property: nameOf.get(p.id) ?? '', tenant: tenantOf.get(r.contract_id) ?? '' }));
    });
    const props = defineSheet<Property>({
      name: 'Inmuebles',
      rows: list.items,
      columns: [
        { header: 'Nombre', type: 'text', width: 22, value: (p) => p.name },
        { header: 'Tipo', type: 'text', width: 14, value: (p) => PROPERTY_TYPE_LABELS[p.type] ?? p.type },
        { header: 'Ubicación', type: 'text', width: 24, value: (p) => p.location ?? '' },
        { header: 'Compra', type: 'date', width: 12, value: (p) => p.purchase_date },
        { header: 'Precio de compra', type: 'money', width: 16, value: (p) => p.purchase_price },
        { header: 'Valor vigente', type: 'money', width: 16, value: (p) => p.current_value },
        { header: 'Fecha del valor', type: 'date', width: 12, value: (p) => p.current_value_date },
        { header: 'Saldo de préstamos', type: 'money', width: 16, value: (p) => p.loans_outstanding },
        { header: 'Capital', type: 'money', width: 16, value: (p) => p.equity },
        { header: 'Renta vigente', type: 'money', width: 14, value: (p) => p.active_contract?.amount ?? null },
        { header: 'Depósito por devolver', type: 'money', width: 16, value: (p) => p.deposits_held },
        { header: 'Estado', type: 'text', width: 10, value: (p) => PROPERTY_STATUS_LABELS[p.status] ?? p.status },
        { header: 'Venta', type: 'date', width: 12, value: (p) => p.sold_at },
        { header: 'Precio de venta', type: 'money', width: 16, value: (p) => p.sale_price },
        { header: 'Ganancia (informativa)', type: 'money', width: 18, value: (p) => p.gain },
        { header: 'Nota', type: 'text', width: 28, value: (p) => p.note ?? '' },
      ],
    });
    const vals = defineSheet<PropertyValuation & { property: string }>({
      name: 'Avalúos',
      rows: valuations,
      columns: [
        { header: 'Inmueble', type: 'text', width: 22, value: (v) => v.property },
        { header: 'Fecha', type: 'date', width: 12, value: (v) => v.date },
        { header: 'Valor', type: 'money', width: 16, value: (v) => v.value },
        { header: 'Fuente', type: 'text', width: 18, value: (v) => VALUATION_SOURCE_LABELS[v.source] ?? v.source },
        { header: 'Inicial', type: 'text', width: 8, value: (v) => (v.is_initial ? 'Sí' : '') },
        { header: 'Nota', type: 'text', width: 28, value: (v) => v.note ?? '' },
      ],
    });
    const rentSheet = defineSheet<PropertyRentItem & { property: string; tenant: string }>({
      name: 'Rentas',
      rows: rents,
      columns: [
        { header: 'Inmueble', type: 'text', width: 22, value: (r) => r.property },
        { header: 'Inquilino', type: 'text', width: 20, value: (r) => r.tenant },
        { header: 'Fecha pactada', type: 'date', width: 12, value: (r) => r.due_date },
        { header: 'Estado', type: 'text', width: 13, value: (r) => RENT_STATUS[r.status] ?? r.status },
        { header: 'Cobrado', type: 'money', width: 14, value: (r) => r.amount },
        { header: 'Fecha de cobro', type: 'date', width: 12, value: (r) => r.movement_date },
      ],
      totals: { label: 'Total', columns: ['Cobrado'] },
    });
    const buffer = await buildWorkbook([props, vals, rentSheet], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'inmuebles.xlsx', buffer };
  }
}
