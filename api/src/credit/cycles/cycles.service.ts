import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { assertActiveCard } from '../card-archive';
import type { IdempotencyScope } from '../../common/idempotency/idempotency.service';
import { amountExceedsDebt, noOpenCycle, notFound, validationError } from '../../common/rejection';
import {
  CreditCard,
  CreditCycle,
  CreditTransaction,
  CreditAdjustmentKind,
  CycleStatus,
  DebitTxType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  addDays,
  civilToday,
  clampedDate,
  toCivilDate,
  utcParts,
} from '../../common/timezone';
import { dateStr, money } from '../credit.serializers';
import type {
  PaymentResponse,
  ResolveNearCutoffResponse,
} from '@finanzapp/contracts';
import { AccountsService } from '../../debit/accounts/accounts.service';
import { PaymentDto } from './dto/payment.dto';
import { ResolveNearCutoffDto } from './dto/resolve-near-cutoff.dto';

const ZERO = new Prisma.Decimal(0);

export interface CycleDates {
  start_date: Date;
  end_date: Date;
  payment_due: Date;
}

@Injectable()
export class CyclesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  // ── Cálculo de fechas (zona de la instancia) ──────────────────────────
  computeCurrentCycleDates(
    cutOffDay: number,
    paymentDueDay: number,
    referenceDate: Date,
  ): CycleDates {
    const today = civilToday(referenceDate);
    const { year, month } = toCivilDate(referenceDate);

    let pastCutoff = clampedDate(year, month, cutOffDay);
    if (pastCutoff.getTime() > today.getTime()) {
      pastCutoff = clampedDate(year, month - 1, cutOffDay);
    }

    const start_date = addDays(pastCutoff, 1);
    const pc = utcParts(pastCutoff);
    const end_date = clampedDate(pc.year, pc.month + 1, cutOffDay);
    const ed = utcParts(end_date);
    const payment_due = clampedDate(ed.year, ed.month + 1, paymentDueDay);

    return { start_date, end_date, payment_due };
  }

  // Fechas del ciclo siguiente al que termina en currentEndDate.
  computeNextCycleDates(
    cutOffDay: number,
    paymentDueDay: number,
    currentEndDate: Date,
  ): CycleDates {
    const start_date = addDays(currentEndDate, 1);
    const ed = utcParts(currentEndDate);
    const end_date = clampedDate(ed.year, ed.month + 1, cutOffDay);
    const nd = utcParts(end_date);
    const payment_due = clampedDate(nd.year, nd.month + 1, paymentDueDay);
    return { start_date, end_date, payment_due };
  }

  createFirstCycle(
    userId: string,
    cardId: string,
    cutOffDay: number,
    paymentDueDay: number,
    tx?: Prisma.TransactionClient,
  ): Promise<CreditCycle> {
    const client = tx ?? this.prisma;
    const { start_date, end_date, payment_due } = this.computeCurrentCycleDates(
      cutOffDay,
      paymentDueDay,
      new Date(),
    );
    return client.creditCycle.create({
      data: {
        userId,
        cardId,
        startDate: start_date,
        endDate: end_date,
        paymentDue: payment_due,
        totalCharged: 0,
        totalPaid: 0,
        status: CycleStatus.open,
      },
    });
  }

  getCurrentOpenCycle(cardId: string) {
    return this.prisma.creditCycle.findFirst({
      where: { cardId, status: CycleStatus.open },
      include: {
        transactions: {
          orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
  }

  // ── Total adeudado del ciclo ────────────────────────────────────────
  // PARTE A: compras únicas del ciclo (is_installment=false).
  // PARTE B: cuotas activas de la tarjeta (is_installment=true, remaining>0).
  // PARTE C (Fase 3c-4): cargos de conciliación con el banco registrados en el
  //   ciclo (credit_adjustments kind=charge). Los abonos van a total_paid.
  async calculateCycleTotal(
    cycleId: string,
    cardId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Prisma.Decimal> {
    const a = await client.creditTransaction.aggregate({
      _sum: { amount: true },
      where: { cycleId, isInstallment: false },
    });
    const b = await client.creditTransaction.aggregate({
      _sum: { installmentAmount: true },
      where: { cardId, isInstallment: true, installmentsRemaining: { gt: 0 } },
    });
    const c = await client.creditAdjustment.aggregate({
      _sum: { amount: true },
      where: { cycleId, kind: CreditAdjustmentKind.charge },
    });
    return (a._sum.amount ?? ZERO).plus(b._sum.installmentAmount ?? ZERO).plus(c._sum.amount ?? ZERO);
  }

  // Total efectivo: el ciclo abierto se calcula; los cerrados usan el
  // snapshot guardado al cerrar (PARTE B cambia con el tiempo).
  async effectiveTotal(cycle: Pick<CreditCycle, 'id' | 'cardId' | 'status' | 'totalCharged'>): Promise<Prisma.Decimal> {
    if (cycle.status === CycleStatus.open) {
      return this.calculateCycleTotal(cycle.id, cycle.cardId);
    }
    return cycle.totalCharged;
  }

  private async assertOwnedCard(userId: string, cardId: string): Promise<CreditCard> {
    const card = await this.prisma.creditCard.findFirst({
      where: { id: cardId, userId },
    });
    if (!card) {
      throw notFound('Tarjeta no encontrada');
    }
    return card;
  }

  // ── Balances de la tarjeta (deuda ciclo anterior + ciclo actual) ────
  // Reutilizado por GET /cycles/current y por el registro de pagos.
  async computeCardBalances(
    cardId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    // Ciclos cerrados, del más reciente al más antiguo.
    const closedCycles = await client.creditCycle.findMany({
      where: { cardId, status: CycleStatus.closed },
      orderBy: { closedAt: 'desc' },
    });
    const lastClosed = closedCycles[0] ?? null;
    // Prisma no compara dos columnas; se filtra en JS (igual que el summary).
    const prevWithDebt =
      closedCycles.find((c) =>
        c.totalCharged.minus(c.totalPaid).greaterThan(ZERO),
      ) ?? null;
    const prevDebt = prevWithDebt
      ? prevWithDebt.totalCharged.minus(prevWithDebt.totalPaid)
      : ZERO;

    const open = await client.creditCycle.findFirst({
      where: { cardId, status: CycleStatus.open },
    });
    const openTotal = open
      ? await this.calculateCycleTotal(open.id, cardId, client)
      : ZERO;
    // La columna total_charged del ciclo abierto vale 0 hasta el cierre; la
    // deuda real es el total dinámico menos los adelantos ya pagados.
    const currentDebt = open ? openTotal.minus(open.totalPaid) : ZERO;

    // Near-cutoff del ciclo cerrado más reciente: [endDate-3, endDate]. Solo se
    // muestra si el ciclo cerró hace 5 días o menos; pasado ese plazo el banner
    // de reasignación deja de tener sentido y desaparece solo (Fix H1).
    let nearCutoff: CreditTransaction[] = [];
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    if (lastClosed?.closedAt && lastClosed.closedAt > fiveDaysAgo) {
      const nearStart = addDays(lastClosed.endDate, -3);
      nearCutoff = await client.creditTransaction.findMany({
        where: {
          cycleId: lastClosed.id,
          nearCutoffReviewed: false,
          transactionDate: { gte: nearStart, lte: lastClosed.endDate },
        },
        orderBy: { transactionDate: 'asc' },
      });
    }

    return {
      open,
      openTotal,
      currentDebt,
      prevWithDebt,
      prevDebt,
      lastClosed,
      nearCutoff,
      totalDebt: prevDebt.plus(currentDebt),
    };
  }

  // ── Resolución permanente de near-cutoff (Fix I) ────────────────────
  // Reemplaza el useState de Fix H3: la confirmación queda en BD
  // (near_cutoff_reviewed) y ya no depende de la sesión/dispositivo.
  async resolveNearCutoff(
    userId: string,
    cardId: string,
    dto: ResolveNearCutoffDto,
  ): Promise<ResolveNearCutoffResponse> {
    assertActiveCard(await this.assertOwnedCard(userId, cardId));

    const balances = await this.computeCardBalances(cardId);
    const validIds = new Set(balances.nearCutoff.map((t) => t.id));
    for (const a of dto.assignments) {
      if (!validIds.has(a.transaction_id)) {
        throw new BadRequestException(
          'Alguna transacción no pertenece a la ventana near-cutoff vigente de esta tarjeta',
        );
      }
    }

    const open = balances.open;
    if (!open) {
      throw new ConflictException('No hay ciclo abierto para esta tarjeta');
    }

    await this.prisma.$transaction(async (tx) => {
      for (const a of dto.assignments) {
        if (a.action === 'move_to_current') {
          await tx.creditTransaction.update({
            where: { id: a.transaction_id },
            data: { cycleId: open.id, nearCutoffReviewed: true },
          });
        } else {
          await tx.creditTransaction.update({
            where: { id: a.transaction_id },
            data: { nearCutoffReviewed: true },
          });
        }
      }
    });

    const updated = await this.computeCardBalances(cardId);
    return {
      resolved_count: dto.assignments.length,
      deuda_ciclo_anterior: money(updated.prevDebt),
      deuda_ciclo_actual: money(updated.currentDebt),
      deuda_total: money(updated.totalDebt),
    };
  }

  // ── Registro de pago (distribuye entre ciclo anterior y actual) ─────
  // Fase 6-1: `idem` (opcional) registra la Idempotency-Key en la misma tx; la
  // respuesta se calcula dentro de la tx (computeCardBalances con `tx`: ve los
  // cambios del pago, igual que antes tras confirmarlo).
  async registerPayment(
    userId: string,
    cardId: string,
    dto: PaymentDto,
    idem?: IdempotencyScope,
  ): Promise<PaymentResponse> {
    const card = await this.assertOwnedCard(userId, cardId);
    assertActiveCard(card);
    const amountPaid = new Prisma.Decimal(dto.amount_paid);
    if (!amountPaid.greaterThan(ZERO)) {
      throw validationError('El monto debe ser mayor a 0');
    }

    const account = await this.prisma.debitAccount.findFirst({
      where: { id: dto.debit_account_id, userId },
    });
    if (!account) {
      throw notFound('Cuenta de débito no encontrada');
    }

    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      // H-1: bloquea la tarjeta ANTES de leer su deuda — serializa dos pagos
      // concurrentes y, además, al cierre automático de ciclo (scheduler, ver
      // `tasks.service.ts` → `autoCycleRollover`, que toma el MISMO candado),
      // para que un pago en vivo y un corte automático no puedan pisarse.
      await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${cardId} FOR UPDATE`;

      const balances = await this.computeCardBalances(cardId, tx);
      const { prevWithDebt, prevDebt, open, totalDebt } = balances;

      if (amountPaid.greaterThan(totalDebt)) {
        throw amountExceedsDebt(
          `El monto ($${money(amountPaid)}) supera la deuda total ($${money(totalDebt)}).`,
        );
      }
      if (!open) {
        throw noOpenCycle('No hay ciclo disponible para el pago', 409);
      }

      let paymentType: 'previous_cycle' | 'advance' | 'split';
      let appliedToPrevious = ZERO;
      let appliedToCurrent = ZERO;

      if (prevWithDebt && amountPaid.lessThanOrEqualTo(prevDebt)) {
        // CASO A: todo al ciclo cerrado.
        paymentType = 'previous_cycle';
        appliedToPrevious = amountPaid;
      } else if (prevWithDebt && amountPaid.greaterThan(prevDebt)) {
        // CASO B: salda el ciclo cerrado, el remanente adelanta al abierto.
        paymentType = 'split';
        appliedToPrevious = prevDebt;
        appliedToCurrent = amountPaid.minus(prevDebt);
      } else {
        // CASO C: sin deuda anterior, todo es adelanto al ciclo abierto.
        paymentType = 'advance';
        appliedToCurrent = amountPaid;
      }

      if (prevWithDebt && appliedToPrevious.greaterThan(ZERO)) {
        await tx.creditCycle.update({
          where: { id: prevWithDebt.id },
          data: { totalPaid: { increment: appliedToPrevious } },
        });
      }
      if (appliedToCurrent.greaterThan(ZERO)) {
        await tx.creditCycle.update({
          where: { id: open.id },
          data: { totalPaid: { increment: appliedToCurrent } },
        });
      }
      // Pago a débito con PF1 (drena sub-apartado primero), por el monto
      // TOTAL en una sola llamada. Si el saldo es insuficiente lanza 400 y
      // todo el pago hace rollback (misma tx).
      // Fase 12-1: operation_id siempre (aunque salga de una sola cuenta) + su reparto entre
      // ciclos, para poder anularlo devolviendo la deuda exacta.
      const operationId = randomUUID();
      await this.accounts.applyWithdrawal(
        dto.debit_account_id,
        amountPaid,
        userId,
        `Pago tarjeta: ${card.name}`,
        dateStr(civilToday(new Date()))!,
        DebitTxType.credit_payment,
        tx,
        card.id, // Fase 3c-2: el pago queda ligado a su tarjeta
        operationId,
      );
      await tx.creditPaymentAllocation.create({
        data: {
          userId,
          cardId: card.id,
          operationId,
          amount: amountPaid,
          previousCycleId: appliedToPrevious.greaterThan(ZERO) ? prevWithDebt!.id : null,
          appliedPrevious: appliedToPrevious,
          currentCycleId: open.id,
          appliedCurrent: appliedToCurrent,
        },
      });

      const updated = await this.computeCardBalances(cardId, tx);
      const body: PaymentResponse = {
        payment_type: paymentType,
        amount_paid: money(amountPaid),
        applied_to_previous: money(appliedToPrevious),
        applied_to_current: money(appliedToCurrent),
        deuda_ciclo_anterior: money(updated.prevDebt),
        deuda_ciclo_actual: money(updated.currentDebt),
        deuda_total: money(updated.totalDebt),
      };
      await idem?.commit(tx, body);
      return body;
    });
  }
}
