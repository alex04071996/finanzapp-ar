import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CreditCardOverview, CreditOverviewResponse } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { civilToday, diffInDays } from '../../common/timezone';
import { dateStr, isoStr, money } from '../../common/serialize';
import { CyclesService } from '../cycles/cycles.service';

const ZERO = new Prisma.Decimal(0);

// ─────────────────────────────────────────────────────────────────────────
// Fase 3c-2 — resumen por tarjeta (GET /api/credit/cards/overview). Fuente
// única de la lista de Crédito y de su Excel. Reutiliza computeCardBalances
// (el mismo cálculo que el detalle y que el pago) y la fórmula de cuotas
// futuras del Resumen (Fix N1: cuota × (restantes − 1)).
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class CreditOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
  ) {}

  async overview(userId: string, includeArchived = false): Promise<CreditOverviewResponse> {
    const today = civilToday(new Date());
    const cards = await this.prisma.creditCard.findMany({
      where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
    });

    const items: CreditCardOverview[] = await Promise.all(
      cards.map(async (card) => {
        const b = await this.cycles.computeCardBalances(card.id);
        const plans = await this.prisma.creditTransaction.findMany({
          where: { cardId: card.id, isInstallment: true, installmentsRemaining: { gt: 0 } },
          select: { installmentAmount: true, installmentsRemaining: true },
        });
        const future = plans.reduce(
          (acc, p) =>
            p.installmentAmount && p.installmentsRemaining
              ? acc.plus(p.installmentAmount.mul(p.installmentsRemaining - 1))
              : acc,
          ZERO,
        );
        const payDate = b.prevWithDebt ? b.prevWithDebt.paymentDue : (b.open?.paymentDue ?? null);
        return {
          id: card.id,
          name: card.name,
          cut_off_day: card.cutOffDay,
          payment_due_day: card.paymentDueDay,
          reminder_days_before: card.reminderDaysBefore,
          cashback_balance: money(card.cashbackBalance),
          archived_at: card.archivedAt ? isoStr(card.archivedAt) : null,
          created_at: isoStr(card.createdAt), // Fase 6-3: orden de alta sin conexión
          deuda_a_pagar: money(b.prevDebt),
          deuda_ciclo_actual: money(b.currentDebt),
          deuda_total: money(b.totalDebt),
          cuotas_futuras: money(future),
          deuda_total_con_cuotas: money(b.totalDebt.plus(future)),
          proximo_pago: payDate
            ? { date: dateStr(payDate), days_until: diffInDays(payDate, today), ciclo: b.prevWithDebt ? 'anterior' : 'actual' }
            : null,
          proximo_corte: b.open ? { date: dateStr(b.open.endDate), days_until: diffInDays(b.open.endDate, today) } : null,
          // Misma regla que CardsService.remove (DELETE archiva): sin deuda real.
          can_archive: !card.archivedAt && !b.totalDebt.greaterThan(ZERO),
        };
      }),
    );

    const active = items.filter((i) => !i.archived_at);
    const sum = (k: 'deuda_a_pagar' | 'deuda_total_con_cuotas' | 'cashback_balance') =>
      money(active.reduce((acc, i) => acc.plus(i[k]), ZERO));
    return {
      items,
      totals: {
        deuda_a_pagar: sum('deuda_a_pagar'),
        deuda_total_con_cuotas: sum('deuda_total_con_cuotas'),
        cashback: sum('cashback_balance'),
      },
    };
  }
}
