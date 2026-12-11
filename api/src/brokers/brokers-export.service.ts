import { Injectable } from '@nestjs/common';
import type { DividendDto, PositionDto, TradeDto } from '@finanzapp/contracts';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { INSTRUMENT_TYPE_LABELS, PRICE_SOURCE_LABELS, TRADE_SIDE_LABELS } from '../common/category-labels';
import { BrokersService } from './brokers.service';

// GET /api/brokers/export (Fase 10b): posiciones, operaciones y dividendos de todas las casas de bolsa.
@Injectable()
export class BrokersExportService {
  constructor(
    private readonly brokers: BrokersService,
    private readonly config: InstanceConfigService,
  ) {}

  async exportAll(userId: string): Promise<{ filename: string; buffer: Buffer }> {
    const list = await this.brokers.list(userId);
    const cfg = this.config.get();
    const nameOf = new Map(list.items.map((b) => [b.id, b.name]));
    const details = await Promise.all(list.items.map((b) => this.brokers.detail(userId, b.id)));
    const trades = details.flatMap((d) => d.trades);
    const dividends = details.flatMap((d) => d.dividends);
    const broker = (id: string) => nameOf.get(id) ?? '';

    const positions = defineSheet<PositionDto>({
      name: 'Posiciones',
      rows: list.positions,
      columns: [
        { header: 'Casa de bolsa', type: 'text', width: 18, value: (p) => broker(p.broker_id) },
        { header: 'Clave', type: 'text', width: 12, value: (p) => p.instrument.ticker },
        { header: 'Nombre', type: 'text', width: 22, value: (p) => p.instrument.name ?? '' },
        { header: 'Tipo', type: 'text', width: 10, value: (p) => INSTRUMENT_TYPE_LABELS[p.instrument.type] ?? p.instrument.type },
        { header: 'Mercado', type: 'text', width: 9, value: (p) => p.instrument.market },
        { header: 'Títulos', type: 'decimal', width: 12, value: (p) => p.titles },
        { header: 'Costo promedio', type: 'decimal', width: 14, value: (p) => p.avg_cost },
        { header: 'Costo', type: 'money', width: 14, value: (p) => p.cost_basis },
        { header: 'Último precio', type: 'decimal', width: 13, value: (p) => p.last_price?.price ?? null },
        { header: 'Fecha del precio', type: 'date', width: 12, value: (p) => p.last_price?.date ?? null },
        { header: 'Fuente', type: 'text', width: 11, value: (p) => (p.last_price ? (PRICE_SOURCE_LABELS[p.last_price.source] ?? p.last_price.source) : 'Sin precio (costo)') },
        { header: 'Valor de mercado', type: 'money', width: 16, value: (p) => p.market_value },
        { header: 'Plusvalía no realizada', type: 'money', width: 18, value: (p) => p.unrealized_gain },
        { header: 'Ganancia realizada', type: 'money', width: 16, value: (p) => p.realized_gain },
      ],
      totals: { label: 'Total', columns: ['Costo', 'Valor de mercado', 'Plusvalía no realizada', 'Ganancia realizada'] },
    });
    const tradeSheet = defineSheet<TradeDto>({
      name: 'Operaciones',
      rows: trades,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (t) => t.date },
        { header: 'Casa de bolsa', type: 'text', width: 18, value: (t) => broker(t.broker_id) },
        { header: 'Operación', type: 'text', width: 10, value: (t) => TRADE_SIDE_LABELS[t.side] ?? t.side },
        { header: 'Clave', type: 'text', width: 12, value: (t) => t.instrument.ticker },
        { header: 'Títulos', type: 'decimal', width: 12, value: (t) => t.titles },
        { header: 'Precio', type: 'decimal', width: 12, value: (t) => t.price },
        { header: 'Comisión', type: 'decimal', width: 11, value: (t) => t.commission },
        { header: 'IVA de la comisión', type: 'decimal', width: 12, value: (t) => t.vat },
        { header: 'Total (costo / neto)', type: 'money', width: 16, value: (t) => t.total },
        { header: 'Ganancia realizada', type: 'money', width: 16, value: (t) => t.realized_gain },
        { header: 'Ya la tenía', type: 'text', width: 10, value: (t) => (t.opening ? 'Sí' : '') },
        { header: 'Nota', type: 'text', width: 24, value: (t) => t.note ?? '' },
      ],
    });
    const divSheet = defineSheet<DividendDto>({
      name: 'Dividendos',
      rows: dividends,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (d) => d.date },
        { header: 'Casa de bolsa', type: 'text', width: 18, value: (d) => broker(d.broker_id) },
        { header: 'Clave', type: 'text', width: 12, value: (d) => d.instrument?.ticker ?? '' },
        { header: 'Bruto', type: 'money', width: 14, value: (d) => d.gross },
        { header: 'Retención', type: 'money', width: 14, value: (d) => d.withheld },
        { header: 'Neto', type: 'money', width: 14, value: (d) => d.net },
        { header: 'Nota', type: 'text', width: 24, value: (d) => d.note ?? '' },
      ],
      totals: { label: 'Total', columns: ['Retención', 'Neto'] },
    });
    const buffer = await buildWorkbook([positions, tradeSheet, divSheet], { currency: cfg.currency, locale: cfg.locale });
    return { filename: 'bolsa.xlsx', buffer };
  }
}
