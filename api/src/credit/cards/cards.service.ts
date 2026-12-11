import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { assertActiveCard } from '../card-archive';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RECURRING_SOURCE_ARCHIVED, type RecurringSourceArchived } from '../../recurring/recurring.events';
import { CreditCard, CycleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { civilToday, diffInDays } from '../../common/timezone';
import {
  dateStr,
  money,
  serializeCard,
  serializeCycle,
  serializeCycleSummary,
  serializeTransaction,
} from '../credit.serializers';
import type {
  CreditCard as CreditCardDto,
  CreditCycleWithBalance,
} from '@finanzapp/contracts';
import { CyclesService } from '../cycles/cycles.service';
import { CreateCardDto } from './dto/create-card.dto';
import { UpdateCardDto } from './dto/update-card.dto';

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
    @Optional() private readonly events?: EventEmitter2, // Fase 8a-1: archivado → pausa recurrentes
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

  async create(userId: string, dto: CreateCardDto): Promise<CreditCardDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const card = await tx.creditCard.create({
        data: {
          userId,
          name: dto.name,
          cutOffDay: dto.cut_off_day,
          paymentDueDay: dto.payment_due_day,
          reminderDaysBefore: dto.reminder_days_before,
        },
      });
      const cycle = await this.cycles.createFirstCycle(
        userId,
        card.id,
        card.cutOffDay,
        card.paymentDueDay,
        tx,
      );
      return { card, cycle };
    });

    return {
      ...serializeCard(result.card),
      current_cycle: serializeCycleSummary(result.cycle),
    };
  }

  // Fix H1: excluye archivadas salvo includeArchived (?include_archived=true).
  async findAll(userId: string, includeArchived = false): Promise<CreditCardDto[]> {
    const cards = await this.prisma.creditCard.findMany({
      where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'asc' },
      include: {
        cycles: { where: { status: CycleStatus.open }, take: 1 },
      },
    });

    return Promise.all(
      cards.map(async (card) => {
        const open = card.cycles[0];
        let summary = null;
        if (open) {
          const total = await this.cycles.effectiveTotal(open);
          summary = { ...serializeCycleSummary(open), total_charged: money(total) };
        }
        return { ...serializeCard(card), current_cycle: summary };
      }),
    );
  }

  async findOne(userId: string, id: string): Promise<CreditCardDto> {
    const card = await this.getOwnedCard(userId, id);
    const cycle = await this.cycles.getCurrentOpenCycle(id);

    let current = null;
    if (cycle) {
      const total = await this.cycles.effectiveTotal(cycle);
      current = {
        ...serializeCycle(cycle),
        total_charged: money(total),
        transactions: cycle.transactions.map(serializeTransaction),
      };
    }
    return { ...serializeCard(card), current_cycle: current };
  }

  async update(userId: string, id: string, dto: UpdateCardDto): Promise<CreditCardDto> {
    assertActiveCard(await this.getOwnedCard(userId, id));

    // Sin restricción: los cambios de cut_off_day/payment_due_day se aplican al
    // próximo ciclo automático (autoCycleRollover); los ciclos existentes no se
    // modifican.
    const data: Prisma.CreditCardUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.cut_off_day !== undefined) data.cutOffDay = dto.cut_off_day;
    if (dto.payment_due_day !== undefined) {
      data.paymentDueDay = dto.payment_due_day;
    }
    if (dto.reminder_days_before !== undefined) {
      data.reminderDaysBefore = dto.reminder_days_before;
    }

    const updated = await this.prisma.creditCard.update({
      where: { id },
      data,
    });
    return serializeCard(updated);
  }

  async remove(userId: string, id: string) {
    const owned = await this.getOwnedCard(userId, id);
    if (owned.archivedAt) {
      return { message: 'Tarjeta eliminada correctamente' };
    }

    // Con el modelo de ciclos (Fix B) toda tarjeta acumula ciclos cerrados;
    // solo se bloquea el borrado si hay deuda pendiente real (anterior + actual).
    const balances = await this.cycles.computeCardBalances(id);
    if (balances.totalDebt.greaterThan(0)) {
      throw new ConflictException(
        'No puedes eliminar esta tarjeta mientras tenga deuda pendiente.',
      );
    }

    // Fix H1: NO se borra (ciclos, cargos y cashback se conservan): se ARCHIVA.
    // Misma validación y misma forma de respuesta que antes.
    await this.prisma.creditCard.update({ where: { id }, data: { archivedAt: new Date() } });
    const evt: RecurringSourceArchived = { userId, cardId: id, name: owned.name };
    await this.events?.emitAsync(RECURRING_SOURCE_ARCHIVED, evt);
    return { message: 'Tarjeta eliminada correctamente' };
  }

  // Fix H1: restaura una tarjeta archivada. El rollover de ciclos (catch-up)
  // recompone su cadena de ciclos en la siguiente corrida del scheduler.
  async unarchive(userId: string, id: string): Promise<CreditCardDto> {
    await this.getOwnedCard(userId, id);
    await this.prisma.creditCard.update({ where: { id }, data: { archivedAt: null } });
    return this.findOne(userId, id);
  }

  async listCycles(
    userId: string,
    cardId: string,
    limit: number,
    offset: number,
  ) {
    await this.getOwnedCard(userId, cardId);

    const [items, total] = await this.prisma.$transaction([
      this.prisma.creditCycle.findMany({
        where: { cardId },
        orderBy: { startDate: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.creditCycle.count({ where: { cardId } }),
    ]);

    const serialized = await Promise.all(
      items.map(async (cycle) => {
        const effective = await this.cycles.effectiveTotal(cycle);
        return { ...serializeCycle(cycle), total_charged: money(effective) };
      }),
    );

    return { total, limit, offset, items: serialized };
  }

  async getCurrentCycle(userId: string, cardId: string): Promise<CreditCycleWithBalance> {
    await this.getOwnedCard(userId, cardId);

    const cycle = await this.cycles.getCurrentOpenCycle(cardId);
    if (!cycle) {
      throw new NotFoundException('No hay ciclo abierto para esta tarjeta');
    }

    const balances = await this.cycles.computeCardBalances(cardId);
    const total = balances.openTotal;
    const today = civilToday(new Date());
    const daysToCutoff = diffInDays(cycle.endDate, today);
    const near_cutoff_warning = daysToCutoff >= 0 && daysToCutoff <= 3;

    // Planes a meses activos de la TARJETA (no del ciclo): las cuotas siguen
    // cargando mes a mes aunque el ciclo donde se originó la compra ya cerró,
    // así que se consultan a nivel de tarjeta (Fix M1). No viven en
    // computeCardBalances para no penalizar sus otros callers (summary/pago/cierre).
    const installmentPlans = await this.prisma.creditTransaction.findMany({
      where: {
        cardId,
        isInstallment: true,
        installmentsRemaining: { gt: 0 },
      },
      orderBy: { createdAt: 'desc' },
    });
    const active_installment_plans = installmentPlans.map((t) => {
      const totalInst = t.totalInstallments ?? 1;
      const remaining = t.installmentsRemaining ?? 0;
      return {
        id: t.id,
        description: t.description,
        amount: money(t.amount),
        installment_amount: money(t.amount.div(totalInst)),
        total_installments: totalInst,
        installments_remaining: remaining,
        installments_paid: totalInst - remaining,
        cycle_id: t.cycleId,
      };
    });

    return {
      ...serializeCycle(cycle),
      total_charged: money(total),
      transactions: cycle.transactions.map(serializeTransaction),
      near_cutoff_warning,
      active_installment_plans,
      // ── Balances (nuevo modelo de ciclos: deuda anterior + actual) ──
      current_cycle_id: cycle.id,
      deuda_ciclo_anterior: money(balances.prevDebt),
      ciclo_anterior_id: balances.prevWithDebt?.id ?? null,
      ciclo_anterior_payment_due: balances.prevWithDebt
        ? dateStr(balances.prevWithDebt.paymentDue)
        : null,
      deuda_ciclo_actual: money(balances.currentDebt),
      deuda_total: money(balances.totalDebt),
      near_cutoff_transactions: balances.nearCutoff.map((t) => ({
        id: t.id,
        description: t.description,
        amount: money(t.amount),
        transaction_date: dateStr(t.transactionDate),
        // current_cycle_id: ciclo (cerrado) donde vive ahora la transacción.
        // new_cycle_id: ciclo abierto actual al que puede reasignarse.
        current_cycle_id: t.cycleId,
        new_cycle_id: cycle.id,
      })),
    };
  }
}
