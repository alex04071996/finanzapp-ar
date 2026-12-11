import { Injectable } from '@nestjs/common';
import type { MovementCategory, MovementKind } from '@finanzapp/contracts';
import { CATEGORY_LABELS, UNCATEGORIZED_LABEL } from '../common/category-labels';
import { PrismaService } from '../prisma/prisma.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { buildWorkbook, defineSheet } from '../export/workbook';
import { MovementsExportQueryDto } from './dto/movements-query.dto';
import { MovementsService } from './movements.service';
import { signedAmountOf, type LegRow, type MovementRow } from './movements.mapper';

// ─────────────────────────────────────────────────────────────────────────
// GET /api/movements/export (Fase 3c-1). Coherente con el feed:
//  - "Movimientos": UNA fila por movimiento, igual que GET /api/movements (una
//    operación de varias cuentas es una fila con su monto total y la columna
//    "Partes" en texto). Fila final de totales.
//  - "Partes": una fila por parte real (cuenta, entra/sale, monto) de cada
//    operación con varias cuentas, para cuadrar cuenta por cuenta.
//  - "Filtros": filtros aplicados y fecha de generación.
// ─────────────────────────────────────────────────────────────────────────

export const KIND_LABELS: Record<MovementKind, string> = {
  expense: 'Gasto',
  income: 'Depósito',
  interest: 'Rendimiento',
  transfer: 'Traspaso',
  card_payment: 'Pago de tarjeta',
  adjustment: 'Ajuste con el banco',
  loan: 'Préstamo', // Fase 9-1
  investment: 'Inversión a plazo', // Fase 10a-1
  property: 'Inmueble', // Fase 10a-2
  broker: 'Bolsa', // Fase 10b
  refund: 'Devolución', // Fase 12-1
};

// Fase 7a-1: etiquetas de categoría en common/category-labels.ts (copia probada de
// @finanzapp/labels). Se re-exporta por compatibilidad con los importadores.
export { CATEGORY_LABELS };

const SORT_LABELS = {
  date_desc: 'Fecha (recientes primero)',
  date_asc: 'Fecha (antiguos primero)',
  amount_desc: 'Monto (mayor primero)',
  amount_asc: 'Monto (menor primero)',
} as const;

const MINUS = '−';
const archived = (name: string, isArchived: boolean) => (isArchived ? `${name} (archivada)` : name);

function legsText(legs: LegRow[] | null): string | null {
  if (!legs || legs.length === 0) return null;
  return legs.map((l) => `${l.account_name} ${l.flow === 'out' ? MINUS : '+'}${Number(l.amount).toFixed(2)}`).join(' · ');
}

// movimientos_2026-11-01_a_2026-11-30.xlsx — sin rango: primera y última fecha
// exportadas; sin filas ni rango: hoy.
export function exportFilename(q: Pick<MovementsExportQueryDto, 'from' | 'to'>, rows: MovementRow[], today: string): string {
  const dates = rows.map((r) => dateStr(r.date)).sort();
  const start = q.from ?? dates[0] ?? today;
  const end = q.to ?? dates[dates.length - 1] ?? today;
  return `movimientos_${start}_a_${end}.xlsx`;
}

interface LegExportRow {
  date: Date;
  description: string;
  account: string;
  flow: 'in' | 'out';
  amount: string;
}

@Injectable()
export class MovementsExportService {
  constructor(
    private readonly movements: MovementsService,
    private readonly prisma: PrismaService,
    private readonly config: InstanceConfigService,
  ) {}

  async export(userId: string, q: MovementsExportQueryDto): Promise<{ filename: string; buffer: Buffer }> {
    const rows = await this.movements.exportRows(userId, q);
    const cfg = this.config.get();
    const today = dateStr(civilToday(new Date()));

    const movements = defineSheet<MovementRow>({
      name: 'Movimientos',
      rows,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (r) => r.date },
        { header: 'Descripción', type: 'text', width: 36, value: (r) => r.description },
        { header: 'Tipo', type: 'text', width: 16, value: (r) => KIND_LABELS[r.kind] },
        { header: 'Origen', type: 'text', width: 9, value: (r) => (r.source === 'credit' ? 'Crédito' : 'Débito') },
        { header: 'Cuenta / tarjeta', type: 'text', width: 26, value: (r) => archived(r.account_name, r.account_archived) },
        {
          header: 'Contraparte',
          type: 'text',
          width: 22,
          // Traspaso: la otra cuenta. Pago de tarjeta (Fase 3c-2): la tarjeta pagada.
          value: (r) => (r.cp_id ? (r.cp_name ?? '(cuenta eliminada)') : r.pay_card_id ? r.pay_card_name : null),
        },
        {
          header: 'Categoría',
          type: 'text',
          width: 20,
          value: (r) => (r.category ? (CATEGORY_LABELS[r.category as MovementCategory] ?? r.category) : null),
        },
        { header: 'Monto', type: 'money', width: 14, value: (r) => r.amount },
        // Traspasos y pagos de tarjeta: vacío (no son gasto ni ingreso), como el feed.
        { header: 'Monto con signo', type: 'money', width: 16, value: (r) => signedAmountOf(r.kind, r.amount, r.flow) },
        {
          header: 'Meses',
          type: 'text',
          width: 10,
          value: (r) =>
            r.is_installment && r.total_installments
              ? // Cuota en curso (mismo criterio que el móvil: pagadas + 1).
                `${Math.min(r.total_installments, r.total_installments - (r.installments_remaining ?? r.total_installments) + 1)} de ${r.total_installments}`
              : null,
        },
        { header: 'Cuota', type: 'money', width: 12, value: (r) => (r.is_installment ? r.installment_amount : null) },
        { header: 'Cashback %', type: 'percent', width: 11, value: (r) => r.cashback_percentage },
        { header: 'Partes', type: 'text', width: 48, value: (r) => legsText(r.legs) },
      ],
      totals: { label: 'Total', columns: ['Monto con signo'] },
    });

    const legRows: LegExportRow[] = rows.flatMap((r) =>
      (r.legs ?? []).map((l) => ({
        date: r.date,
        description: r.description,
        account: l.account_name,
        flow: l.flow,
        amount: l.amount,
      })),
    );
    const parts = defineSheet<LegExportRow>({
      name: 'Partes',
      rows: legRows,
      columns: [
        { header: 'Fecha', type: 'date', width: 12, value: (l) => l.date },
        { header: 'Descripción de la operación', type: 'text', width: 36, value: (l) => l.description },
        { header: 'Cuenta', type: 'text', width: 28, value: (l) => l.account },
        { header: 'Dirección', type: 'text', width: 10, value: (l) => (l.flow === 'in' ? 'Entra' : 'Sale') },
        { header: 'Monto', type: 'money', width: 14, value: (l) => l.amount },
      ],
    });

    const filters = defineSheet<[string, string]>({
      name: 'Filtros',
      rows: await this.filterRows(userId, q, rows.length, today),
      columns: [
        { header: 'Filtro', type: 'text', width: 22, value: (f) => f[0] },
        { header: 'Valor', type: 'text', width: 60, value: (f) => f[1] },
      ],
    });

    const buffer = await buildWorkbook([movements, parts, filters], { currency: cfg.currency, locale: cfg.locale });
    return { filename: exportFilename(q, rows, today), buffer };
  }

  private async filterRows(
    userId: string,
    q: MovementsExportQueryDto,
    count: number,
    today: string,
  ): Promise<[string, string][]> {
    const out: [string, string][] = [
      ['Generado', `${today} (FinanzApp)`],
      ['Desde', q.from ?? 'Sin límite'],
      ['Hasta', q.to ?? 'Sin límite'],
      ['Origen', q.source === 'credit' ? 'Crédito' : q.source === 'debit' ? 'Débito' : 'Todos'],
    ];
    if (q.account_id) {
      const a = await this.prisma.debitAccount.findFirst({ where: { id: q.account_id, userId }, select: { name: true } });
      out.push(['Cuenta', a?.name ?? q.account_id]);
    }
    if (q.card_id) {
      const c = await this.prisma.creditCard.findFirst({ where: { id: q.card_id, userId }, select: { name: true } });
      out.push(['Tarjeta', c?.name ?? q.card_id]);
    }
    out.push(['Tipo', q.kind?.length ? q.kind.map((k) => KIND_LABELS[k]).join(', ') : 'Todos']);
    const cats = [...(q.category ?? []).map((c) => CATEGORY_LABELS[c] ?? c), ...(q.uncategorized ? [UNCATEGORIZED_LABEL] : [])];
    out.push(['Categoría', cats.length ? cats.join(', ') : 'Todas']);
    out.push(['Búsqueda', q.q?.trim() || '—']);
    out.push(['Orden', SORT_LABELS[q.sort ?? 'date_desc']]);
    out.push(['Movimientos', String(count)]);
    return out;
  }
}
