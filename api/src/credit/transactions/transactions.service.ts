import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertActiveCard } from '../card-archive';
import { CycleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, parseCivilDateOnly } from '../../common/timezone';
import { serializeTransaction } from '../credit.serializers';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { UpdateCycleDto } from './dto/update-cycle.dto';
import type { IdempotencyScope } from '../../common/idempotency/idempotency.service';
import { noOpenCycle, notFound, validationError } from '../../common/rejection';
import { resolvePropertyLink } from '../../common/property-link';
import { resolveJobLink } from '../../common/job-link';

const ZERO = new Prisma.Decimal(0);

function installmentAmountOf(amount: Prisma.Decimal, n: number): Prisma.Decimal {
  return amount.div(n).toDecimalPlaces(2); // ROUND_HALF_UP por defecto
}

function cashbackAmountOf(amount: Prisma.Decimal, pct: Prisma.Decimal): Prisma.Decimal {
  return amount.mul(pct).div(100).toDecimalPlaces(2);
}

function parseDate(value: string): Date {
  try {
    return parseCivilDateOnly(value);
  } catch (e) {
    throw validationError((e as Error).message);
  }
}

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  // Fase 6-1: `idem` (opcional) registra la Idempotency-Key en la misma tx.
  // Fase 8a-1: `recurringOccurrenceId` (opcional) vincula la compra a su ocurrencia recurrente.
  async create(userId: string, dto: CreateTransactionDto, idem?: IdempotencyScope, recurringOccurrenceId?: string) {
    const card = await this.prisma.creditCard.findFirst({
      where: { id: dto.card_id, userId },
    });
    if (!card) {
      throw notFound('Tarjeta no encontrada');
    }
    assertActiveCard(card);
    const cycle = await this.prisma.creditCycle.findFirst({
      where: { cardId: card.id, status: CycleStatus.open },
    });
    if (!cycle) {
      throw noOpenCycle('No hay ciclo abierto para esta tarjeta', 404);
    }

    const amount = new Prisma.Decimal(dto.amount);
    const txDate = parseDate(dto.transaction_date);

    let installmentAmount: Prisma.Decimal | null = null;
    let installmentsRemaining: number | null = null;
    if (dto.is_installment) {
      installmentAmount = installmentAmountOf(amount, dto.total_installments!);
      installmentsRemaining = dto.total_installments!;
    }

    let cashbackAmount: Prisma.Decimal | null = null;
    let cashbackPercentage: Prisma.Decimal | null = null;
    if (dto.has_cashback) {
      cashbackPercentage = new Prisma.Decimal(dto.cashback_percentage!);
      cashbackAmount = cashbackAmountOf(amount, cashbackPercentage);
    }

    return this.prisma.$transaction(async (tx) => {
      await idem?.begin(tx);
      const propertyId = await resolvePropertyLink(tx, userId, dto.property_id); // Fase 10a-2
      const jobId = await resolveJobLink(tx, userId, dto.job_id); // Fase 11-1
      const row = await tx.creditTransaction.create({
        data: {
          userId: card.userId,
          cardId: card.id,
          cycleId: cycle.id,
          amount,
          description: dto.description,
          transactionDate: txDate,
          isInstallment: dto.is_installment,
          totalInstallments: dto.is_installment ? dto.total_installments! : null,
          installmentsRemaining,
          installmentAmount,
          hasCashback: dto.has_cashback,
          cashbackPercentage,
          cashbackAmount,
          category: dto.category ?? null,
          recurringOccurrenceId: recurringOccurrenceId ?? null,
          propertyId,
          jobId,
        },
      });
      if (cashbackAmount) {
        await tx.creditCard.update({
          where: { id: card.id },
          data: { cashbackBalance: { increment: cashbackAmount } },
        });
      }
      const body = serializeTransaction(row);
      await idem?.commit(tx, body);
      return body;
    });
  }

  async findMany(userId: string, cardId?: string, cycleId?: string) {
    if (!cardId && !cycleId) {
      throw new BadRequestException('Se requiere cardId o cycleId');
    }
    if (cardId) {
      const owned = await this.prisma.creditCard.findFirst({
        where: { id: cardId, userId },
      });
      if (!owned) {
        throw new NotFoundException('Tarjeta no encontrada');
      }
    }
    if (cycleId) {
      const cyc = await this.prisma.creditCycle.findUnique({
        where: { id: cycleId },
        include: { card: true },
      });
      if (!cyc || cyc.card.userId !== userId) {
        throw new NotFoundException('Ciclo no encontrado');
      }
      if (cardId && cyc.cardId !== cardId) {
        throw new BadRequestException('cardId y cycleId no coinciden');
      }
    }

    const where: Prisma.CreditTransactionWhereInput = {};
    if (cardId) where.cardId = cardId;
    if (cycleId) where.cycleId = cycleId;

    const items = await this.prisma.creditTransaction.findMany({
      where,
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
    });
    return items.map(serializeTransaction);
  }

  async update(userId: string, id: string, dto: UpdateTransactionDto) {
    const existing = await this.prisma.creditTransaction.findUnique({
      where: { id },
      include: { card: true, cycle: true },
    });
    if (!existing || existing.card.userId !== userId) {
      throw new NotFoundException('Transacción no encontrada');
    }
    assertActiveCard(existing.card);
    if (existing.cycle.status !== CycleStatus.open) {
      throw new ConflictException(
        'Solo se pueden editar transacciones de un ciclo abierto',
      );
    }

    const amount =
      dto.amount !== undefined ? new Prisma.Decimal(dto.amount) : existing.amount;

    // Cuotas: recalcular y resetear remaining (el ciclo sigue abierto).
    const isInstallment =
      dto.is_installment !== undefined
        ? dto.is_installment
        : existing.isInstallment;
    let totalInstallments: number | null = null;
    let installmentAmount: Prisma.Decimal | null = null;
    let installmentsRemaining: number | null = null;
    if (isInstallment) {
      totalInstallments =
        dto.total_installments !== undefined
          ? dto.total_installments
          : existing.totalInstallments;
      if (!totalInstallments) {
        throw new BadRequestException('total_installments es requerido');
      }
      installmentAmount = installmentAmountOf(amount, totalInstallments);
      installmentsRemaining = totalInstallments;
    }

    // Cashback: recalcular y ajustar balance por delta (nuevo - previo).
    const hasCashback =
      dto.has_cashback !== undefined ? dto.has_cashback : existing.hasCashback;
    let cashbackPercentage: Prisma.Decimal | null = null;
    let cashbackAmount: Prisma.Decimal | null = null;
    if (hasCashback) {
      cashbackPercentage =
        dto.cashback_percentage !== undefined
          ? new Prisma.Decimal(dto.cashback_percentage)
          : existing.cashbackPercentage;
      if (!cashbackPercentage) {
        throw new BadRequestException('cashback_percentage es requerido');
      }
      cashbackAmount = cashbackAmountOf(amount, cashbackPercentage);
    }

    const txDate =
      dto.transaction_date !== undefined
        ? parseDate(dto.transaction_date)
        : existing.transactionDate;

    const propertyId = await resolvePropertyLink(this.prisma, userId, dto.property_id, existing.propertyId); // Fase 10a-2
    const jobId = await resolveJobLink(this.prisma, userId, dto.job_id, existing.jobId); // Fase 11-1
    const updated = await this.prisma.$transaction(async (tx) => {
      // H-1: bloquea ESTA compra y relee su cashbackAmount actual para calcular
      // el delta — dos ediciones paralelas de la MISMA compra (doble envío del
      // mismo PUT) ya no pueden aplicar el delta dos veces: la segunda, tras el
      // candado, calcula su delta contra el valor que dejó la primera (0).
      await tx.$queryRaw`SELECT id FROM credit_transactions WHERE id = ${id} FOR UPDATE`;
      const current = await tx.creditTransaction.findUniqueOrThrow({ where: { id } });
      const delta = (cashbackAmount ?? ZERO).minus(current.cashbackAmount ?? ZERO);
      const row = await tx.creditTransaction.update({
        where: { id },
        data: {
          amount,
          description: dto.description ?? existing.description,
          transactionDate: txDate,
          isInstallment,
          totalInstallments,
          installmentsRemaining,
          installmentAmount,
          hasCashback,
          cashbackPercentage,
          cashbackAmount,
          category:
            dto.category !== undefined ? dto.category : existing.category,
          propertyId,
          jobId,
        },
      });
      if (!delta.isZero()) {
        await tx.creditCard.update({
          where: { id: existing.cardId },
          data: { cashbackBalance: { increment: delta } },
        });
      }
      return row;
    });

    return serializeTransaction(updated);
  }

  async remove(userId: string, id: string) {
    const existing = await this.prisma.creditTransaction.findUnique({
      where: { id },
      include: { card: true, cycle: true },
    });
    if (!existing || existing.card.userId !== userId) {
      throw new NotFoundException('Transacción no encontrada');
    }
    assertActiveCard(existing.card);
    if (existing.cycle.status !== CycleStatus.open) {
      throw new ConflictException(
        'Solo se pueden eliminar transacciones de un ciclo abierto',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (existing.hasCashback && existing.cashbackAmount) {
        // H-1: bloquea la tarjeta antes de leer cashbackBalance — dos borrados
        // paralelos (de compras distintas, con cashback) ya no pueden pisarse.
        await tx.$queryRaw`SELECT id FROM credit_cards WHERE id = ${existing.cardId} FOR UPDATE`;
        // El balance nunca debe quedar negativo (p.ej. si el cashback ya se
        // redimió): MAX(0, balance − cashback_amount).
        const card = await tx.creditCard.findUnique({
          where: { id: existing.cardId },
          select: { cashbackBalance: true },
        });
        const next = Prisma.Decimal.max(
          ZERO,
          (card?.cashbackBalance ?? ZERO).minus(existing.cashbackAmount),
        );
        await tx.creditCard.update({
          where: { id: existing.cardId },
          data: { cashbackBalance: next },
        });
      }
      await tx.creditTransaction.delete({ where: { id } });
    });

    return { message: 'Transacción eliminada correctamente' };
  }

  // Reasigna una transacción near-cutoff a otro ciclo de la misma tarjeta.
  async reassignCycle(userId: string, id: string, dto: UpdateCycleDto) {
    const existing = await this.prisma.creditTransaction.findUnique({
      where: { id },
      include: { card: true, cycle: true },
    });
    if (!existing || existing.card.userId !== userId) {
      throw new NotFoundException('Transacción no encontrada');
    }
    assertActiveCard(existing.card);

    const target = await this.prisma.creditCycle.findFirst({
      where: { id: dto.cycle_id, cardId: existing.cardId },
    });
    if (!target) {
      throw new BadRequestException(
        'El ciclo destino no pertenece a esta tarjeta',
      );
    }

    // Solo transacciones near-cutoff son reasignables: transaction_date dentro
    // de [endDate-3, endDate] del ciclo donde vive actualmente.
    const nearStart = addDays(existing.cycle.endDate, -3);
    const d = existing.transactionDate.getTime();
    if (d < nearStart.getTime() || d > existing.cycle.endDate.getTime()) {
      throw new BadRequestException(
        'Solo se pueden reasignar transacciones cercanas al día de corte',
      );
    }

    const updated = await this.prisma.creditTransaction.update({
      where: { id },
      data: { cycleId: dto.cycle_id },
    });
    return serializeTransaction(updated);
  }
}
