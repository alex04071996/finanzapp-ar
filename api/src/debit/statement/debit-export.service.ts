import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DifferenceType, Prisma, SnapshotSource } from '@prisma/client';
import type { DebitAccountOverview, DebitStatementMaxRows, ExportTooLargeError, PaymentFrequency } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { CATEGORY_LABELS } from '../../common/category-labels';
import { debitCategoryOf } from '../debit.serializers';
import { addDays, civilToday, dateOnly, parseCivilDateOnly, toCivilDate } from '../../common/timezone';
import { dateStr } from '../../common/serialize';
import { buildWorkbook, defineSheet } from '../../export/workbook';
import { slug } from '../../export/xlsx-response';
import { civilDayStartInstant, reconstructDailyCloses } from '../../snapshots/daily-reconstruct';
import { DebitOverviewService } from '../overview/debit-overview.service';
import {
  computeStatement,
  DEBIT_TX_LABELS,
  INFLOW_TYPES,
  OUTFLOW_TYPES,
  POINT_SOURCE_LABELS,
  pointFromPhoto,
  type PointBalance,
} from './statement';

const ZERO = new Prisma.Decimal(0);
export const STATEMENT_MAX_ROWS: DebitStatementMaxRows = 10000;

export const FREQUENCY_LABELS: Record<PaymentFrequency, string> = {
  daily: 'Diaria',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  four_monthly: 'Cuatrimestral',
  semi_annual: 'Semestral',
};

const DIFFERENCE_LABELS: Record<DifferenceType, string> = {
  unregistered_expense: 'Gasto no registrado',
  unregistered_deposit: 'Depósito no registrado',
  undefined: 'No sé / Indefinido',
};

const yesNo = (b: boolean) => (b ? 'Sí' : 'No');

function parseDate(value: string, field: string): Date {
  try {
    return parseCivilDateOnly(value);
  } catch {
    throw new BadRequestException(`${field} no es una fecha válida`);
  }
}

@Injectable()
export class DebitExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: InstanceConfigService,
    private readonly overview: DebitOverviewService,
  ) {}

  private format() {
    const c = this.config.get();
    return { currency: c.currency, locale: c.locale };
  }

  // ── Lista de cuentas (mismas cifras que GET /debit/accounts/overview) ──
  async accounts(userId: string, includeArchived: boolean): Promise<{ filename: string; buffer: Buffer }> {
    const { items, month } = await this.overview.overview(userId, includeArchived);
    const inv = (a: DebitAccountOverview) => a.investment_config;
    const sheet = defineSheet<DebitAccountOverview>({
      name: 'Cuentas',
      rows: items,
      columns: [
        { header: 'Cuenta', type: 'text', width: 24, value: (a) => a.name },
        { header: 'Estado', type: 'text', width: 10, value: (a) => (a.archived_at ? 'Archivada' : 'Activa') },
        { header: 'Tipo', type: 'text', width: 22, value: (a) => (a.type === 'investment' ? 'Ahorro con rendimiento' : 'Efectivo') },
        { header: 'Principal', type: 'money', width: 15, value: (a) => a.principal_balance },
        { header: 'Excedente', type: 'money', width: 15, value: (a) => a.excedente?.balance ?? null },
        { header: 'Saldo total', type: 'money', width: 15, value: (a) => a.total_balance },
        { header: 'Tasa anual', type: 'percent', width: 11, value: (a) => inv(a)?.annual_rate ?? null },
        { header: 'Frecuencia de pago', type: 'text', width: 17, value: (a) => (inv(a) ? FREQUENCY_LABELS[inv(a)!.payment_frequency] : null) },
        { header: 'Solo días hábiles', type: 'text', width: 16, value: (a) => (inv(a) ? yesNo(inv(a)!.weekdays_only) : null) },
        { header: 'Tope', type: 'money', width: 14, value: (a) => inv(a)?.cap_amount ?? null },
        { header: 'Tasa del excedente', type: 'percent', width: 17, value: (a) => a.excedente?.investment_config?.annual_rate ?? null },
        { header: 'Rendimientos del mes', type: 'money', width: 19, value: (a) => a.interest_month },
        { header: 'Rendimientos del mes anterior', type: 'money', width: 26, value: (a) => a.interest_prev_month },
      ],
      totals: {
        label: 'Total',
        columns: ['Principal', 'Excedente', 'Saldo total', 'Rendimientos del mes', 'Rendimientos del mes anterior'],
      },
    });
    return { filename: `cuentas_${month.to}.xlsx`, buffer: await buildWorkbook([sheet], this.format()) };
  }

  // ── Corte mensual de un periodo (Fase 3c-4): por cuenta calculado, reportado,
  // diferencia, clasificación y nota (mismas cifras que GET …/reconciliation) ──
  async period(userId: string, periodId: string): Promise<{ filename: string; buffer: Buffer }> {
    const period = await this.prisma.monthlyPeriod.findFirst({ where: { id: periodId, userId } });
    if (!period) throw new NotFoundException('Periodo no encontrado');
    const recs = await this.prisma.monthlyReconciliation.findMany({
      where: { periodId },
      include: { account: { select: { name: true, archivedAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const label = `${String(period.periodMonth).padStart(2, '0')}/${period.periodYear}`;
    const withDiff = recs.filter((r) => !r.difference.isZero());
    type R = { concepto: string; monto?: Prisma.Decimal | null; detalle?: string | null };
    const resumen: R[] = [
      { concepto: 'Periodo', detalle: label },
      { concepto: 'Del', detalle: dateStr(period.startDate) },
      { concepto: 'Al', detalle: period.endDate ? dateStr(period.endDate) : 'Abierto' },
      { concepto: 'Estado', detalle: period.status === 'closed' ? 'Cerrado' : 'Abierto' },
      { concepto: 'Cuentas conciliadas', detalle: String(recs.length) },
      { concepto: 'Cuentas con diferencia', detalle: String(withDiff.length) },
      { concepto: 'Sin clasificar', detalle: String(withDiff.filter((r) => !r.differenceType).length) },
      { concepto: 'Diferencia total', monto: recs.reduce((a, r) => a.plus(r.difference), ZERO) },
      { concepto: 'Nota', detalle: 'El calculado es el saldo de la cuenta principal; el excedente no se concilia en el corte.' },
      { concepto: 'Generado', detalle: dateStr(civilToday(new Date())) },
    ];
    type C = (typeof recs)[number];
    const sheets = [
      defineSheet<R>({
        name: 'Resumen',
        rows: resumen,
        columns: [
          { header: 'Concepto', type: 'text', width: 26, value: (r) => r.concepto },
          { header: 'Monto', type: 'money', width: 16, value: (r) => r.monto ?? null },
          { header: 'Detalle', type: 'text', width: 70, value: (r) => r.detalle ?? null },
        ],
      }),
      defineSheet<C>({
        name: 'Corte',
        rows: recs,
        columns: [
          { header: 'Cuenta', type: 'text', width: 24, value: (r) => r.account.name + (r.account.archivedAt ? ' (archivada)' : '') },
          { header: 'Calculado', type: 'money', width: 15, value: (r) => r.calculatedBalance },
          { header: 'Reportado', type: 'money', width: 15, value: (r) => r.reportedBalance },
          { header: 'Diferencia', type: 'money', width: 14, value: (r) => r.difference },
          {
            header: 'Clasificación',
            type: 'text',
            width: 24,
            value: (r) => (r.difference.isZero() ? 'Sin diferencia' : r.differenceType ? DIFFERENCE_LABELS[r.differenceType] : 'Sin clasificar'),
          },
          { header: 'Nota', type: 'text', width: 34, value: (r) => r.notes },
        ],
        totals: { label: 'Total', columns: ['Calculado', 'Reportado', 'Diferencia'] },
      }),
    ];
    const filename = `corte_${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}.xlsx`;
    return { filename, buffer: await buildWorkbook(sheets, this.format()) };
  }

  // ── Estado de cuenta de un periodo (principal + excedente) ──
  async statement(userId: string, accountId: string, fromStr: string, toStr: string): Promise<{ filename: string; buffer: Buffer }> {
    const account = await this.prisma.debitAccount.findFirst({
      where: { id: accountId, userId, isSubAccount: false },
      include: { children: { where: { isSubAccount: true } } },
    });
    if (!account) throw new NotFoundException('Cuenta no encontrada');

    const today = civilToday(new Date());
    const from = parseDate(fromStr, 'from');
    let to = parseDate(toStr, 'to');
    if (from.getTime() > to.getTime()) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    if (from.getTime() > today.getTime()) throw new BadRequestException('El periodo no puede empezar después de hoy');
    if (to.getTime() > today.getTime()) to = today; // el saldo final de hoy es el saldo actual
    const openDay = addDays(from, -1);
    const isLive = to.getTime() === today.getTime();

    const group = [account, ...account.children];
    const groupIds = group.map((a) => a.id);
    const subIds = new Set(account.children.map((c) => c.id));
    const periodWhere = { userId, accountId: { in: groupIds }, transactionDate: { gte: from, lte: to } };

    const count = await this.prisma.debitTransaction.count({ where: periodWhere });
    if (count > STATEMENT_MAX_ROWS) {
      const body: ExportTooLargeError = {
        statusCode: 422,
        code: 'EXPORT_TOO_LARGE',
        message: `El periodo tiene demasiados movimientos para exportar (máximo ${STATEMENT_MAX_ROWS}). Elige un periodo más corto.`,
        count,
        max: STATEMENT_MAX_ROWS,
      };
      throw new UnprocessableEntityException(body);
    }

    const windowStart = civilDayStartInstant(from);
    const windowEnd = civilDayStartInstant(addDays(to, 1));
    const [movements, allMovements, allDiffs, recons, snapshots, photoRows, otherAccounts] = await Promise.all([
      this.prisma.debitTransaction.findMany({
        where: periodWhere,
        include: { creditCard: { select: { name: true } } },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      // Historial completo del grupo (para recalcular los cierres con el historial actual).
      this.prisma.debitTransaction.findMany({
        where: { userId, accountId: { in: groupIds } },
        select: { accountId: true, transactionDate: true, type: true, amount: true },
      }),
      this.prisma.monthlyReconciliation.findMany({
        where: { accountId: { in: groupIds } },
        select: { accountId: true, createdAt: true, difference: true },
      }),
      this.prisma.monthlyReconciliation.findMany({
        where: { accountId: { in: groupIds }, createdAt: { gte: windowStart, lt: windowEnd } },
        include: { period: { select: { periodMonth: true, periodYear: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.dailySnapshot.findMany({
        where: { userId, date: { in: [openDay, to] } },
        select: { date: true, source: true },
      }),
      this.prisma.dailyAccountBalance.findMany({
        where: { userId, accountId: { in: groupIds }, date: { in: [openDay, to] } },
        select: { date: true, balance: true },
      }),
      this.prisma.debitAccount.findMany({ where: { userId }, select: { id: true, name: true } }),
    ]);

    // Cierres de openDay y `to` recalculados con el historial actual.
    const reconAccounts = group.map((a) => {
      const c = toCivilDate(a.createdAt);
      return { id: a.id, name: a.name, parentId: a.parentId, currentBalance: a.currentBalance, createdDay: dateOnly(c.year, c.month, c.day) };
    });
    const [histOpen, histClose] = reconstructDailyCloses(
      reconAccounts,
      allMovements.map((m) => ({ accountId: m.accountId, date: m.transactionDate, type: m.type, amount: m.amount })),
      allDiffs,
      [openDay, to],
    );
    const principalCreated = reconAccounts[0]!.createdDay;
    const point = (day: Date, hist: Prisma.Decimal): PointBalance => {
      const snap = snapshots.find((s) => s.date.getTime() === day.getTime());
      const rows = photoRows.filter((r) => r.date.getTime() === day.getTime()).map((r) => r.balance);
      return pointFromPhoto(day, (snap?.source as SnapshotSource | undefined) ?? null, rows, hist, principalCreated.getTime() <= day.getTime());
    };
    const opening = point(openDay, histOpen!.total);
    const live = group.reduce((a, g) => a.plus(g.currentBalance), ZERO);
    const closing: PointBalance = isLive
      ? { date: to, reported: live, history: histClose!.total, source: 'live' }
      : point(to, histClose!.total);

    const result = computeStatement(opening, closing, movements, recons.map((r) => r.difference));
    const names = new Map(otherAccounts.map((a) => [a.id, a.name]));

    type R = { concepto: string; monto?: Prisma.Decimal | null; detalle?: string | null };
    const resumen: R[] = [
      { concepto: 'Cuenta', detalle: account.name + (account.archivedAt ? ' (archivada)' : '') },
      { concepto: 'Tipo', detalle: account.type === 'investment' ? 'Ahorro con rendimiento' : 'Efectivo' },
      { concepto: 'Periodo', detalle: `${dateStr(from)} a ${dateStr(to)}` },
      { concepto: 'Incluye', detalle: subIds.size ? 'Cuenta principal y su excedente' : 'Cuenta principal' },
      { concepto: `Saldo inicial (cierre del ${dateStr(openDay)})`, monto: opening.reported, detalle: POINT_SOURCE_LABELS[opening.source] },
    ];
    if (!opening.reported.equals(opening.history)) {
      resumen.push({
        concepto: '   Ese día según el historial actual',
        monto: opening.history,
        detalle: 'Difiere de la foto: hubo movimientos registrados, editados o borrados después de tomarla',
      });
    }
    for (const t of INFLOW_TYPES) resumen.push({ concepto: `(+) ${DEBIT_TX_LABELS[t]}`, monto: result.byType[t] });
    resumen.push({ concepto: 'Total de entradas', monto: result.inflows });
    for (const t of OUTFLOW_TYPES) resumen.push({ concepto: `(−) ${DEBIT_TX_LABELS[t]}`, monto: result.byType[t] });
    resumen.push(
      { concepto: 'Total de salidas', monto: result.outflows },
      { concepto: 'Saldo calculado (inicial + entradas − salidas)', monto: result.calculated },
      {
        concepto: isLive ? `Saldo final (actual, ${dateStr(to)})` : `Saldo final (cierre del ${dateStr(to)})`,
        monto: closing.reported,
        detalle: POINT_SOURCE_LABELS[closing.source],
      },
    );
    if (!closing.reported.equals(closing.history)) {
      resumen.push({
        concepto: '   Ese día según el historial actual',
        monto: closing.history,
        detalle: isLive
          ? 'Difiere del saldo actual: hay movimientos con fecha posterior a hoy'
          : 'Difiere de la foto: hubo movimientos registrados, editados o borrados después de tomarla',
      });
    }
    resumen.push(
      { concepto: 'Diferencia (final − calculado)', monto: result.difference },
      {
        concepto: '   Por conciliaciones del corte',
        monto: result.reconciliations,
        detalle: recons.length ? `${recons.length} conciliación(es) en el periodo (hoja Conciliaciones)` : null,
      },
      { concepto: '   Por cambios posteriores a las fotos', monto: result.afterPhoto },
      {
        concepto: 'Diferencia sin explicar',
        monto: result.unexplained,
        detalle: result.unexplained.isZero()
          ? 'Cuadra: inicial + movimientos + ajustes = final'
          : 'No cuadra: revisa movimientos con fecha anterior a la creación de la cuenta',
      },
    );
    if (recons.length) {
      resumen.push({ concepto: 'Nota', detalle: 'El saldo corrido de la hoja Movimientos no incluye los ajustes del corte.' });
    }
    resumen.push({ concepto: 'Generado', detalle: dateStr(today) });

    type M = (typeof movements)[number] & { running: Prisma.Decimal };
    const rows: M[] = movements.map((m, i) => ({ ...m, running: result.running[i]! }));
    const isIn = (t: M['type']) => INFLOW_TYPES.includes(t);
    const counterpart = (m: M): string | null => {
      if (m.type === 'credit_payment') return m.creditCard?.name ?? null;
      if (m.transferCounterpartId) return names.get(m.transferCounterpartId) ?? null;
      return null;
    };
    const categoryText = (m: M): string | null => {
      const c = debitCategoryOf(m);
      return c ? CATEGORY_LABELS[c] : null;
    };
    type C = (typeof recons)[number];
    const sheets = [
      defineSheet<R>({
        name: 'Resumen',
        rows: resumen,
        columns: [
          { header: 'Concepto', type: 'text', width: 46, value: (r) => r.concepto },
          { header: 'Monto', type: 'money', width: 16, value: (r) => r.monto ?? null },
          { header: 'Detalle', type: 'text', width: 70, value: (r) => r.detalle ?? null },
        ],
      }),
      defineSheet<M>({
        name: 'Movimientos',
        rows,
        columns: [
          { header: 'Fecha', type: 'date', width: 12, value: (m) => m.transactionDate },
          { header: 'Descripción', type: 'text', width: 34, value: (m) => m.description },
          { header: 'Tipo', type: 'text', width: 18, value: (m) => DEBIT_TX_LABELS[m.type] },
          // Fase 7a-1: categoría efectiva (gasto/ingreso; rendimientos → derivada).
          { header: 'Categoría', type: 'text', width: 22, value: (m) => categoryText(m) },
          { header: 'Apartado', type: 'text', width: 11, value: (m) => (subIds.has(m.accountId) ? 'Excedente' : 'Principal') },
          { header: 'Contraparte', type: 'text', width: 22, value: counterpart },
          { header: 'Entrada', type: 'money', width: 14, value: (m) => (isIn(m.type) ? m.amount : null) },
          { header: 'Salida', type: 'money', width: 14, value: (m) => (isIn(m.type) ? null : m.amount) },
          { header: 'Saldo corrido', type: 'money', width: 15, value: (m) => m.running },
        ],
        totals: { label: 'Total', columns: ['Entrada', 'Salida'] },
      }),
      defineSheet<C>({
        name: 'Conciliaciones',
        rows: recons,
        columns: [
          { header: 'Fecha del corte', type: 'date', width: 15, value: (r) => { const c = toCivilDate(r.createdAt); return dateOnly(c.year, c.month, c.day); } },
          { header: 'Periodo', type: 'text', width: 10, value: (r) => `${String(r.period.periodMonth).padStart(2, '0')}/${r.period.periodYear}` },
          { header: 'Saldo calculado', type: 'money', width: 16, value: (r) => r.calculatedBalance },
          { header: 'Saldo reportado', type: 'money', width: 16, value: (r) => r.reportedBalance },
          { header: 'Diferencia', type: 'money', width: 14, value: (r) => r.difference },
          { header: 'Clasificación', type: 'text', width: 22, value: (r) => (r.differenceType ? DIFFERENCE_LABELS[r.differenceType] : 'Sin clasificar') },
          { header: 'Notas', type: 'text', width: 34, value: (r) => r.notes },
        ],
        totals: { label: 'Total', columns: ['Diferencia'] },
      }),
    ];
    const filename = `estado_${slug(account.name, 'cuenta')}_${dateStr(from)}_a_${dateStr(to)}.xlsx`;
    return { filename, buffer: await buildWorkbook(sheets, this.format()) };
  }
}
