import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreditAdjustment, CreditAdjustmentKind, Prisma } from '@prisma/client';
import type { CreditAdjustment as CreditAdjustmentDto, ReconcileCardResponse } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { civilToday } from '../../common/timezone';
import { dateStr, isoStr, money } from '../../common/serialize';
import { assertActiveCard } from '../card-archive';
import { CyclesService } from '../cycles/cycles.service';
import { ReconcileCardDto } from './dto/reconcile-card.dto';

const ZERO = new Prisma.Decimal(0);

export const STALE_PREVIEW_MESSAGE =
  'La deuda de la tarjeta cambió desde la vista previa; revisa la diferencia y vuelve a confirmar';
export const NO_DIFFERENCE_MESSAGE = 'El saldo del banco coincide con la deuda de la app: no hay nada que ajustar';

export function serializeAdjustment(a: CreditAdjustment): CreditAdjustmentDto {
  return {
    id: a.id,
    card_id: a.cardId,
    cycle_id: a.cycleId,
    kind: a.kind,
    reason: a.reason,
    amount: money(a.amount),
    bank_balance: money(a.bankBalance),
    app_balance: money(a.appBalance),
    applied_previous: money(a.appliedPrevious),
    applied_current: money(a.appliedCurrent),
    previous_cycle_id: a.previousCycleId,
    note: a.note,
    adjustment_date: dateStr(a.adjustmentDate),
    created_at: isoStr(a.createdAt),
  };
}

// Reparto de un abono como pago sin dinero (misma regla que registerPayment):
// primero la deuda del ciclo anterior, el resto al ciclo abierto.
export function allocateCredit(amount: Prisma.Decimal, prevDebt: Prisma.Decimal): { previous: Prisma.Decimal; current: Prisma.Decimal } {
  const previous = prevDebt.greaterThan(ZERO) ? Prisma.Decimal.min(amount, prevDebt) : ZERO;
  return { previous, current: amount.minus(previous) };
}

// ─────────────────────────────────────────────────────────────────────────
// Conciliación de la deuda real de una tarjeta con su banco (Fase 3c-4).
// Deuda de la app = computeCardBalances().totalDebt (anterior + actual, SIN
// cuotas futuras). La diferencia queda como CreditAdjustment inmutable; nunca
// se reescribe un total ya registrado (sustituye al viejo POST …/reconcile).
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class AdjustmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
  ) {}

  async reconcile(userId: string, cardId: string, dto: ReconcileCardDto): Promise<ReconcileCardResponse> {
    const card = await this.prisma.creditCard.findFirst({ where: { id: cardId, userId } });
    if (!card) throw new NotFoundException('Tarjeta no encontrada');
    assertActiveCard(card);
    const bank = new Prisma.Decimal(dto.bank_balance);

    const adjustment = await this.prisma.$transaction(
      async (tx) => {
        const b = await this.cycles.computeCardBalances(cardId, tx);
        if (!b.open) throw new NotFoundException('La tarjeta no tiene un ciclo abierto');
        if (!b.totalDebt.equals(new Prisma.Decimal(dto.expected_app_balance))) {
          throw new ConflictException(STALE_PREVIEW_MESSAGE);
        }
        const diff = bank.minus(b.totalDebt);
        if (diff.isZero()) throw new BadRequestException(NO_DIFFERENCE_MESSAGE);

        const base = {
          userId,
          cardId,
          cycleId: b.open.id,
          reason: dto.reason,
          bankBalance: bank,
          appBalance: b.totalDebt,
          note: dto.note?.trim() || null,
          adjustmentDate: civilToday(new Date()),
        };
        if (diff.greaterThan(ZERO)) {
          // Cargo: entra al total del ciclo abierto (calculateCycleTotal, parte C).
          return tx.creditAdjustment.create({
            data: { ...base, kind: CreditAdjustmentKind.charge, amount: diff, appliedCurrent: diff },
          });
        }
        // Abono: pago sin dinero. bank ≥ 0 ⇒ amount ≤ deuda total.
        const amount = diff.neg();
        const { previous, current } = allocateCredit(amount, b.prevDebt);
        if (b.prevWithDebt && previous.greaterThan(ZERO)) {
          await tx.creditCycle.update({ where: { id: b.prevWithDebt.id }, data: { totalPaid: { increment: previous } } });
        }
        if (current.greaterThan(ZERO)) {
          await tx.creditCycle.update({ where: { id: b.open.id }, data: { totalPaid: { increment: current } } });
        }
        return tx.creditAdjustment.create({
          data: {
            ...base,
            kind: CreditAdjustmentKind.credit,
            amount,
            appliedPrevious: previous,
            appliedCurrent: current,
            previousCycleId: previous.greaterThan(ZERO) ? b.prevWithDebt!.id : null,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    const after = await this.cycles.computeCardBalances(cardId);
    return {
      adjustment: serializeAdjustment(adjustment),
      deuda_ciclo_anterior: money(after.prevDebt),
      deuda_ciclo_actual: money(after.currentDebt),
      deuda_total: money(after.totalDebt),
    };
  }

  async list(userId: string, cardId: string): Promise<CreditAdjustmentDto[]> {
    const card = await this.prisma.creditCard.findFirst({ where: { id: cardId, userId }, select: { id: true } });
    if (!card) throw new NotFoundException('Tarjeta no encontrada');
    const rows = await this.prisma.creditAdjustment.findMany({
      where: { cardId },
      orderBy: [{ adjustmentDate: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(serializeAdjustment);
  }
}
