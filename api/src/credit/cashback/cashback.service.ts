import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertActiveCard } from '../card-archive';
import { CreditCard, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CyclesService } from '../cycles/cycles.service';
import {
  money,
  serializeAdjustment,
  serializeRedemption,
} from '../credit.serializers';
import type { CashbackInfo, RedeemResponse } from '@finanzapp/contracts';
import { ReconcileCashbackDto } from './dto/reconcile-cashback.dto';

@Injectable()
export class CashbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
  ) {}

  private async getOwnedCard(userId: string, id: string): Promise<CreditCard> {
    const card = await this.prisma.creditCard.findFirst({
      where: { id, userId },
    });
    if (!card) {
      throw new NotFoundException('Tarjeta no encontrada');
    }
    return card;
  }

  async getCashback(userId: string, cardId: string): Promise<CashbackInfo> {
    const card = await this.getOwnedCard(userId, cardId);
    const redemptions = await this.prisma.cashbackRedemption.findMany({
      where: { cardId },
      orderBy: { redeemedAt: 'desc' },
    });
    const adjustments = await this.prisma.cashbackAdjustment.findMany({
      where: { cardId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      cashback_balance: money(card.cashbackBalance),
      redemptions: redemptions.map(serializeRedemption),
      adjustments: adjustments.map(serializeAdjustment),
    };
  }

  // Reconcilia el balance acumulado de la tarjeta al valor real del banco
  // (Fix R1). Registra la diferencia como un CashbackAdjustment auditable. El
  // ajuste puede ser negativo (el banco muestra menos que la app).
  async reconcile(userId: string, cardId: string, dto: ReconcileCashbackDto): Promise<CashbackInfo> {
    const card = await this.getOwnedCard(userId, cardId);
    assertActiveCard(card);
    const newBalance = new Prisma.Decimal(dto.real_balance.toFixed(2));

    await this.prisma.$transaction(async (tx) => {
      // H-1: bloquea la tarjeta y relee el balance ANTES de comparar — dos
      // reconciliaciones paralelas con metas distintas ya no se pisan (sin
      // esto, la última en comitear ganaba silenciosamente).
      await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${cardId} FOR UPDATE`;
      const fresh = await tx.creditCard.findUniqueOrThrow({ where: { id: cardId } });
      const previousBalance = fresh.cashbackBalance;
      const adjustmentAmount = newBalance.minus(previousBalance);
      if (adjustmentAmount.isZero()) {
        throw new BadRequestException(
          'El balance ya coincide con el valor indicado',
        );
      }
      await tx.creditCard.update({
        where: { id: cardId },
        data: { cashbackBalance: newBalance },
      });
      await tx.cashbackAdjustment.create({
        data: {
          userId,
          cardId,
          previousBalance,
          newBalance,
          adjustmentAmount,
          note: dto.note ?? null,
        },
      });
    });

    return this.getCashback(userId, cardId);
  }

  // Redime automáticamente TODO el cashback acumulado contra la deuda del
  // ciclo ANTERIOR cerrado. El ciclo actual (abierto) nunca se toca: si no
  // hay deuda cerrada pendiente, el cashback se acumula hasta el próximo
  // corte. No recibe body: el monto y el ciclo objetivo se calculan aquí.
  async redeem(userId: string, cardId: string): Promise<RedeemResponse> {
    const card = await this.getOwnedCard(userId, cardId);
    assertActiveCard(card);

    const redeemedAmount = await this.prisma.$transaction(async (tx) => {
      // H-1: bloquea la tarjeta y relee cashbackBalance/deuda ANTES de validar
      // — dos redenciones paralelas ya no pueden acreditar el mismo cashback
      // dos veces al total_paid del ciclo (mismo patrón que el pago de tarjeta).
      await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${cardId} FOR UPDATE`;
      const fresh = await tx.creditCard.findUniqueOrThrow({ where: { id: cardId } });
      const cashbackAmount = fresh.cashbackBalance;
      if (!cashbackAmount.greaterThan(0)) {
        throw new BadRequestException('No tienes cashback disponible');
      }

      const balances = await this.cycles.computeCardBalances(cardId, tx);
      // Solo el ciclo cerrado más reciente con deuda es redimible. Sin él,
      // no se redime nada aunque el ciclo abierto tenga deuda.
      const target = balances.prevWithDebt;
      if (!target) {
        throw new BadRequestException(
          'No hay deuda pendiente del ciclo anterior. El cashback se acumulará hasta tu próximo ciclo.',
        );
      }

      if (cashbackAmount.greaterThan(balances.prevDebt)) {
        throw new BadRequestException(
          `El cashback ($${money(cashbackAmount)}) supera la deuda del ciclo anterior ($${money(balances.prevDebt)}).`,
        );
      }

      await tx.creditCard.update({
        where: { id: cardId },
        data: { cashbackBalance: 0 },
      });
      await tx.creditCycle.update({
        where: { id: target.id },
        data: { totalPaid: { increment: cashbackAmount } },
      });
      await tx.cashbackRedemption.create({
        data: {
          userId,
          cardId,
          amount: cashbackAmount,
          description: 'Cashback redimido automáticamente',
          redeemedAt: new Date(),
        },
      });
      return cashbackAmount;
    });

    const updated = await this.cycles.computeCardBalances(cardId);
    return {
      redeemed_amount: money(redeemedAmount),
      deuda_ciclo_anterior: money(updated.prevDebt),
      deuda_ciclo_actual: money(updated.currentDebt),
      deuda_total: money(updated.totalDebt),
    };
  }
}
