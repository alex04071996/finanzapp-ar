import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { CreditAdjustmentKind, CreditAdjustmentReason, CreditCycle, CreditTransaction, CycleStatus, DebitTxType, Prisma } from '@prisma/client';
import type { CreditCardOverview, CycleInstallmentsResponse, ExportTooLargeError, TransactionCategory } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { civilToday } from '../../common/timezone';
import { dateStr, money } from '../../common/serialize';
import { buildWorkbook, defineSheet } from '../../export/workbook';
import { slug as baseSlug } from '../../export/xlsx-response';
import { CATEGORY_LABELS } from '../../common/category-labels';
import { CyclesService } from '../cycles/cycles.service';
import { CreditOverviewService } from '../overview/credit-overview.service';

const ZERO = new Prisma.Decimal(0);

export const ADJUSTMENT_REASON_LABELS: Record<CreditAdjustmentReason, string> = {
  interest: 'Intereses',
  fee: 'Comisión',
  tax: 'IVA',
  bonus: 'Bonificación',
  other: 'Otro',
};
export const CYCLE_EXPORT_MAX_ROWS = 10000;

// "Banco Sur Platino" → "banco-sur-platino" (nombre de archivo seguro en Content-Disposition).
export const slug = (name: string): string => baseSlug(name, 'tarjeta');

export interface InstallmentCharge {
  id: string;
  description: string;
  purchaseDate: Date;
  amount: Prisma.Decimal; // monto total de la compra
  installmentAmount: Prisma.Decimal;
  number: number; // cuota N…
  total: number; // …de M
}

// ─────────────────────────────────────────────────────────────────────────
// Cuotas cobradas en un ciclo.
//  - ABIERTO: exactas — los planes con cuotas restantes (lo mismo que suma
//    calculateCycleTotal, PARTE B). Cuota N = total − restantes + 1.
//  - CERRADO: el cierre solo guarda el total (snapshot). Se reconstruyen por la
//    posición del ciclo respecto al ciclo de la compra (una cuota por cierre) y
//    se aceptan SOLO si cuadran al centavo con total_charged − compras únicas
//    (decisión del usuario); si no, `exact=false` y se exporta una sola línea.
// ─────────────────────────────────────────────────────────────────────────
export function installmentsForCycle(
  cycle: Pick<CreditCycle, 'id' | 'status' | 'totalCharged'>,
  orderedCycleIds: string[], // ciclos de la tarjeta por fecha de inicio ascendente
  plans: CreditTransaction[], // compras a meses de la tarjeta
  oneOffTotal: Prisma.Decimal, // Σ compras únicas del ciclo
): { charges: InstallmentCharge[]; total: Prisma.Decimal; exact: boolean } {
  const toCharge = (p: CreditTransaction, number: number): InstallmentCharge => ({
    id: p.id,
    description: p.description,
    purchaseDate: p.transactionDate,
    amount: p.amount,
    installmentAmount: p.installmentAmount ?? ZERO,
    number,
    total: p.totalInstallments ?? 1,
  });
  if (cycle.status === CycleStatus.open) {
    const charges = plans
      .filter((p) => (p.installmentsRemaining ?? 0) > 0)
      .map((p) => toCharge(p, (p.totalInstallments ?? 1) - (p.installmentsRemaining ?? 0) + 1));
    const total = charges.reduce((acc, c) => acc.plus(c.installmentAmount), ZERO);
    return { charges, total, exact: true };
  }
  const idx = orderedCycleIds.indexOf(cycle.id);
  const charges = plans
    .map((p) => ({ p, n: idx - orderedCycleIds.indexOf(p.cycleId) + 1 }))
    .filter(({ p, n }) => orderedCycleIds.includes(p.cycleId) && n >= 1 && n <= (p.totalInstallments ?? 1))
    .map(({ p, n }) => toCharge(p, n));
  const expected = cycle.totalCharged.minus(oneOffTotal);
  const total = charges.reduce((acc, c) => acc.plus(c.installmentAmount), ZERO);
  return { charges, total: total.equals(expected) ? total : expected, exact: total.equals(expected) };
}

interface PaymentRow {
  date: Date;
  account: string;
  amount: Prisma.Decimal;
}

@Injectable()
export class CreditExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: InstanceConfigService,
    private readonly cycles: CyclesService,
    private readonly overview: CreditOverviewService,
  ) {}

  private format() {
    const c = this.config.get();
    return { currency: c.currency, locale: c.locale };
  }

  // ── Lista de tarjetas (mismas cifras que GET /credit/cards/overview) ──
  async cards(userId: string, includeArchived: boolean): Promise<{ filename: string; buffer: Buffer }> {
    const { items } = await this.overview.overview(userId, includeArchived);
    const today = dateStr(civilToday(new Date()));
    const sheet = defineSheet<CreditCardOverview>({
      name: 'Tarjetas',
      rows: items,
      columns: [
        { header: 'Tarjeta', type: 'text', width: 22, value: (c) => c.name },
        { header: 'Estado', type: 'text', width: 10, value: (c) => (c.archived_at ? 'Archivada' : 'Activa') },
        { header: 'Día de corte', type: 'integer', width: 12, value: (c) => c.cut_off_day },
        { header: 'Día de pago', type: 'integer', width: 12, value: (c) => c.payment_due_day },
        { header: 'Próximo corte', type: 'date', width: 14, value: (c) => c.proximo_corte?.date ?? null },
        { header: 'Días al corte', type: 'integer', width: 12, value: (c) => c.proximo_corte?.days_until ?? null },
        { header: 'Fecha límite de pago', type: 'date', width: 18, value: (c) => c.proximo_pago?.date ?? null },
        { header: 'Días para pagar', type: 'integer', width: 14, value: (c) => c.proximo_pago?.days_until ?? null },
        { header: 'Deuda a pagar', type: 'money', width: 15, value: (c) => c.deuda_a_pagar },
        { header: 'Deuda del ciclo actual', type: 'money', width: 20, value: (c) => c.deuda_ciclo_actual },
        { header: 'Deuda total', type: 'money', width: 15, value: (c) => c.deuda_total },
        { header: 'Cuotas futuras', type: 'money', width: 15, value: (c) => c.cuotas_futuras },
        { header: 'Deuda total con cuotas', type: 'money', width: 20, value: (c) => c.deuda_total_con_cuotas },
        { header: 'Cashback', type: 'money', width: 12, value: (c) => c.cashback_balance },
      ],
      totals: {
        label: 'Total',
        columns: ['Deuda a pagar', 'Deuda del ciclo actual', 'Deuda total', 'Cuotas futuras', 'Deuda total con cuotas', 'Cashback'],
      },
    });
    return { filename: `tarjetas_${today}.xlsx`, buffer: await buildWorkbook([sheet], this.format()) };
  }

  // Datos comunes de un ciclo: tarjeta, ciclo (id o "current") y sus cuotas del periodo.
  private async cycleBase(userId: string, cardId: string, cycleId: string) {
    const card = await this.prisma.creditCard.findFirst({ where: { id: cardId, userId } });
    if (!card) throw new NotFoundException('Tarjeta no encontrada');
    const cycle =
      cycleId === 'current'
        ? await this.prisma.creditCycle.findFirst({ where: { cardId, status: CycleStatus.open } })
        : await this.prisma.creditCycle.findFirst({ where: { id: cycleId, cardId } });
    if (!cycle) throw new NotFoundException(cycleId === 'current' ? 'No hay ciclo abierto para esta tarjeta' : 'Ciclo no encontrado');
    const [purchases, plans, allCycles] = await Promise.all([
      this.prisma.creditTransaction.findMany({
        where: { cycleId: cycle.id },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.creditTransaction.findMany({
        where: { cardId, isInstallment: true },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.creditCycle.findMany({ where: { cardId }, orderBy: { startDate: 'asc' }, select: { id: true } }),
    ]);
    const oneOff = purchases.filter((p) => !p.isInstallment).reduce((acc, p) => acc.plus(p.amount), ZERO);
    // Fase 3c-4: ajustes con el banco del ciclo (cargos en su total) y abonos aplicados a él.
    const adjustments = await this.prisma.creditAdjustment.findMany({
      where: { cardId, OR: [{ cycleId: cycle.id }, { previousCycleId: cycle.id }] },
      orderBy: [{ adjustmentDate: 'asc' }, { createdAt: 'asc' }],
    });
    const charges = adjustments
      .filter((a) => a.kind === CreditAdjustmentKind.charge && a.cycleId === cycle.id)
      .reduce((acc, a) => acc.plus(a.amount), ZERO);
    // El total al cierre incluye los cargos: se restan junto con las compras únicas.
    const inst = installmentsForCycle(cycle, allCycles.map((c) => c.id), plans, oneOff.plus(charges));
    return { card, cycle, purchases, oneOff, inst, adjustments, charges };
  }

  // Cuotas del periodo para la pantalla (mismo cálculo y misma validación que el Excel).
  async installments(userId: string, cardId: string, cycleId: string): Promise<CycleInstallmentsResponse> {
    const { cycle, inst } = await this.cycleBase(userId, cardId, cycleId);
    return {
      cycle_id: cycle.id,
      exact: inst.exact,
      total: money(inst.total),
      charges: inst.exact
        ? inst.charges.map((c) => ({
            transaction_id: c.id,
            description: c.description,
            purchase_date: dateStr(c.purchaseDate),
            amount: money(c.amount),
            installment_amount: money(c.installmentAmount),
            number: c.number,
            total_installments: c.total,
          }))
        : [],
    };
  }

  // ── Estado de un ciclo (actual o cerrado) ──
  async cycle(userId: string, cardId: string, cycleId: string): Promise<{ filename: string; buffer: Buffer }> {
    const { card, cycle, purchases, oneOff, inst, adjustments, charges } = await this.cycleBase(userId, cardId, cycleId);
    // Fase 3c-2: pagos LIGADOS a la tarjeta registrados dentro del periodo.
    const payments = await this.prisma.debitTransaction.findMany({
      where: {
        userId,
        creditCardId: cardId,
        type: DebitTxType.credit_payment,
        transactionDate: { gte: cycle.startDate, lte: cycle.endDate },
      },
      include: { account: { select: { name: true, parentId: true, parent: { select: { name: true } } } } },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
    });
    if (purchases.length + payments.length > CYCLE_EXPORT_MAX_ROWS) {
      const body: ExportTooLargeError = {
        statusCode: 422,
        code: 'EXPORT_TOO_LARGE',
        message: `El ciclo tiene demasiados movimientos para exportar (máximo ${CYCLE_EXPORT_MAX_ROWS}).`,
        count: purchases.length + payments.length,
        max: CYCLE_EXPORT_MAX_ROWS,
      };
      throw new UnprocessableEntityException(body);
    }

    const isOpen = cycle.status === CycleStatus.open;
    const charged = isOpen ? await this.cycles.calculateCycleTotal(cycle.id, cardId) : cycle.totalCharged;
    const balances = isOpen ? await this.cycles.computeCardBalances(cardId) : null;

    // Pagos: una fila por pago (las partes PF1 sub + principal de una operación se unen).
    const byOp = new Map<string, PaymentRow>();
    for (const p of payments) {
      const key = p.operationId ?? p.id;
      const account = p.account.parent?.name ?? p.account.name;
      const prev = byOp.get(key);
      byOp.set(key, prev ? { ...prev, amount: prev.amount.plus(p.amount) } : { date: p.transactionDate, account, amount: p.amount });
    }
    const paymentRows = [...byOp.values()];
    const unlinked = await this.prisma.debitTransaction.count({
      where: { userId, type: DebitTxType.credit_payment, creditCardId: null, transactionDate: { gte: cycle.startDate, lte: cycle.endDate } },
    });

    type R = { concepto: string; monto?: Prisma.Decimal | null; detalle?: string | null };
    const resumen: R[] = [
      { concepto: 'Tarjeta', detalle: card.name + (card.archivedAt ? ' (archivada)' : '') },
      { concepto: 'Día de corte / día de pago', detalle: `${card.cutOffDay} / ${card.paymentDueDay}` },
      { concepto: 'Periodo del ciclo', detalle: `${dateStr(cycle.startDate)} a ${dateStr(cycle.endDate)}` },
      { concepto: 'Fecha límite de pago', detalle: dateStr(cycle.paymentDue) },
      { concepto: 'Estado', detalle: isOpen ? 'Abierto (en curso)' : 'Cerrado' },
      { concepto: 'Compras del ciclo (sin meses)', monto: oneOff },
      {
        concepto: 'Cuotas de planes a meses del periodo',
        monto: inst.total,
        detalle: inst.exact ? null : 'Total al cierre (el detalle por plan no cuadra al centavo; ver hoja Cuotas)',
      },
      { concepto: 'Ajustes con el banco (cargos)', monto: charges, detalle: charges.isZero() ? null : 'Ver hoja Ajustes' },
      { concepto: 'Total cargado', monto: charged },
      { concepto: 'Total aplicado a este ciclo (pagos, cashback y abonos)', monto: cycle.totalPaid },
      { concepto: 'Saldo del ciclo', monto: charged.minus(cycle.totalPaid) },
      { concepto: 'Pagos registrados en el periodo', monto: paymentRows.reduce((a, p) => a.plus(p.amount), ZERO) },
    ];
    if (balances) {
      resumen.push(
        { concepto: 'Deuda del ciclo anterior', monto: balances.prevDebt },
        { concepto: 'Deuda total (anterior + actual)', monto: balances.totalDebt },
        { concepto: 'Cashback disponible', monto: card.cashbackBalance },
      );
    }
    if (unlinked > 0) {
      resumen.push({
        concepto: 'Nota',
        detalle: `${unlinked} pago(s) de tarjeta del periodo sin enlace a su tarjeta (anteriores a la Fase 3c-2) no aparecen en la hoja Pagos.`,
      });
    }
    resumen.push({ concepto: 'Generado', detalle: dateStr(civilToday(new Date())) });

    const sheets = [
      defineSheet<R>({
        name: 'Resumen',
        rows: resumen,
        columns: [
          { header: 'Concepto', type: 'text', width: 44, value: (r) => r.concepto },
          { header: 'Monto', type: 'money', width: 16, value: (r) => r.monto ?? null },
          { header: 'Detalle', type: 'text', width: 60, value: (r) => r.detalle ?? null },
        ],
      }),
      defineSheet<CreditTransaction>({
        name: 'Compras',
        rows: purchases,
        columns: [
          { header: 'Fecha', type: 'date', width: 12, value: (t) => t.transactionDate },
          { header: 'Descripción', type: 'text', width: 34, value: (t) => t.description },
          { header: 'Categoría', type: 'text', width: 20, value: (t) => (t.category ? CATEGORY_LABELS[t.category as TransactionCategory] : null) },
          { header: 'Monto de la compra', type: 'money', width: 18, value: (t) => t.amount },
          { header: 'Meses', type: 'integer', width: 8, value: (t) => (t.isInstallment ? t.totalInstallments : null) },
          // A meses: su cargo de este periodo es la cuota (hoja "Cuotas del periodo").
          { header: 'Cargo en este ciclo', type: 'money', width: 18, value: (t) => (t.isInstallment ? null : t.amount) },
          { header: 'Cashback %', type: 'percent', width: 11, value: (t) => (t.hasCashback ? t.cashbackPercentage : null) },
          { header: 'Cashback', type: 'money', width: 12, value: (t) => (t.hasCashback ? t.cashbackAmount : null) },
        ],
        totals: { label: 'Total', columns: ['Cargo en este ciclo', 'Cashback'] },
      }),
      inst.exact
        ? defineSheet<InstallmentCharge>({
            name: 'Cuotas del periodo',
            rows: inst.charges,
            columns: [
              { header: 'Compra', type: 'text', width: 34, value: (c) => c.description },
              { header: 'Fecha de compra', type: 'date', width: 15, value: (c) => c.purchaseDate },
              { header: 'Monto de la compra', type: 'money', width: 18, value: (c) => c.amount },
              { header: 'Cuota', type: 'text', width: 10, value: (c) => `${c.number} de ${c.total}` },
              { header: 'Monto de la cuota', type: 'money', width: 17, value: (c) => c.installmentAmount },
            ],
            totals: { label: 'Total', columns: ['Monto de la cuota'] },
          })
        : defineSheet<{ total: Prisma.Decimal }>({
            name: 'Cuotas del periodo',
            rows: [{ total: inst.total }],
            columns: [
              { header: 'Concepto', type: 'text', width: 50, value: () => 'Cuotas de planes a meses (total al cierre)' },
              { header: 'Monto', type: 'money', width: 16, value: (r) => r.total },
            ],
          }),
      defineSheet<(typeof adjustments)[number]>({
        name: 'Ajustes',
        rows: adjustments,
        columns: [
          { header: 'Fecha', type: 'date', width: 12, value: (a) => a.adjustmentDate },
          { header: 'Tipo', type: 'text', width: 9, value: (a) => (a.kind === CreditAdjustmentKind.charge ? 'Cargo' : 'Abono') },
          { header: 'Motivo', type: 'text', width: 14, value: (a) => ADJUSTMENT_REASON_LABELS[a.reason] },
          { header: 'Saldo del banco', type: 'money', width: 16, value: (a) => a.bankBalance },
          { header: 'Deuda en la app', type: 'money', width: 16, value: (a) => a.appBalance },
          { header: 'Monto', type: 'money', width: 13, value: (a) => a.amount },
          {
            header: 'Aplicado a este ciclo',
            type: 'money',
            width: 19,
            value: (a) => (a.cycleId === cycle.id ? a.appliedCurrent : a.appliedPrevious),
          },
          { header: 'Nota', type: 'text', width: 30, value: (a) => a.note },
        ],
      }),
      defineSheet<PaymentRow>({
        name: 'Pagos',
        rows: paymentRows,
        columns: [
          { header: 'Fecha', type: 'date', width: 12, value: (p) => p.date },
          { header: 'Cuenta de débito', type: 'text', width: 26, value: (p) => p.account },
          { header: 'Monto', type: 'money', width: 14, value: (p) => p.amount },
        ],
        totals: { label: 'Total', columns: ['Monto'] },
      }),
    ];
    const filename = `estado_${slug(card.name)}_${dateStr(cycle.startDate)}_a_${dateStr(cycle.endDate)}.xlsx`;
    return { filename, buffer: await buildWorkbook(sheets, this.format()) };
  }
}
