import { Injectable } from '@nestjs/common';
import {
  AccountType,
  CycleStatus,
  DebitTxType,
  PeriodStatus,
  Prisma,
  SnapshotSource,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { loansOutstanding } from '../loans/loan-ledger';
import { loansReceivable } from '../loans/loans-given.service';
import { termPosition } from '../investments/term-ledger';
import { propertyPosition } from '../properties/property-ledger';
import { brokerPosition } from '../brokers/broker-ledger';
import { netWorthOf } from '../properties/property-calc';
import { jobsReceivable } from '../jobs/job-ledger';
import { CyclesService } from '../credit/cycles/cycles.service';
import { civilToday, dateOnly, diffInDays } from '../common/timezone';
import { dateStr, money } from '../credit/credit.serializers';
import type { CardScheduleItem, NetWorthHistoryResponse, NetWorthPoint, SummaryResponse } from '@finanzapp/contracts';

const ZERO = new Prisma.Decimal(0);

@Injectable()
export class SummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cycles: CyclesService,
  ) {}

  // Fase 10a-2: evolución del patrimonio total = fotos del día 1 (hasta 24; NULL
  // antes de v1.20.0, sin recalcular la historia) + hoy en vivo.
  async getNetWorthHistory(userId: string, now: Date = new Date()): Promise<NetWorthHistoryResponse> {
    const summary = await this.getSnapshot(userId);
    const current = summary.net_worth!;
    const today = civilToday(now);
    const ym = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const snaps = await this.prisma.monthlySnapshot.findMany({
      where: { userId },
      orderBy: { month: 'desc' },
      take: 24,
      select: { month: true, netWorth: true },
    });
    const points: NetWorthPoint[] = snaps
      .reverse()
      .map((s) => ({ month: ym(s.month), date: dateStr(s.month), net_worth: money(s.netWorth), live: false }));
    points.push({ month: ym(today), date: dateStr(today), net_worth: current.total, live: true });
    return { current, points };
  }

  async getSnapshot(userId: string, now: Date = new Date()): Promise<SummaryResponse> {
    const today = civilToday(now);

    // Gastos reales de débito del mes en curso (día 1 → hoy). SOLO informativo:
    // no afecta net_position, deuda_total_credito ni ningún otro cálculo (Fix A3).
    const primerDiaMes = dateOnly(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      1,
    );

    const [
      cards,
      accounts,
      period,
      unreadCount,
      closedCycles,
      plans,
      gastosMesAgg,
      gastosMesAnteriorAgg,
      monthStartSnap,
    ] = await Promise.all([
        this.prisma.creditCard.findMany({
          where: { userId, archivedAt: null }, // Fix H1
          include: { cycles: { where: { status: CycleStatus.open }, take: 1 } },
        }),
        // Fix H1: archivadas fuera (su saldo es 0 de todas formas).
        this.prisma.debitAccount.findMany({ where: { userId, archivedAt: null } }),
        this.prisma.monthlyPeriod.findFirst({
          where: { userId, status: PeriodStatus.open },
        }),
        this.prisma.scheduledNotification.count({
          where: { userId, readAt: null },
        }),
        this.prisma.creditCycle.findMany({
          where: { card: { userId, archivedAt: null }, status: CycleStatus.closed },
          orderBy: { closedAt: 'desc' },
          select: {
            cardId: true,
            totalCharged: true,
            totalPaid: true,
            paymentDue: true,
            card: { select: { name: true } },
          },
        }),
        this.prisma.creditTransaction.findMany({
          where: {
            card: { userId, archivedAt: null },
            isInstallment: true,
            installmentsRemaining: { gt: 0 },
          },
          select: { installmentsRemaining: true, installmentAmount: true },
        }),
        this.prisma.debitTransaction.aggregate({
          where: {
            userId,
            type: DebitTxType.expense,
            transactionDate: { gte: primerDiaMes, lte: today },
          },
          _sum: { amount: true },
        }),
        // Fase 3b: gastos de débito del mes calendario ANTERIOR completo.
        this.prisma.debitTransaction.aggregate({
          where: {
            userId,
            type: DebitTxType.expense,
            transactionDate: {
              gte: dateOnly(today.getUTCFullYear(), today.getUTCMonth() - 1, 1),
              lt: primerDiaMes,
            },
          },
          _sum: { amount: true },
        }),
        // Fase 3b: base "inicio de mes" (MonthlySnapshot del mes en curso).
        this.prisma.monthlySnapshot.findUnique({
          where: { userId_month: { userId, month: primerDiaMes } },
        }),
      ]);

    const gastosDebitoMes = gastosMesAgg._sum.amount ?? ZERO;

    // ── Crédito ──────────────────────────────────────────────────
    // Total dinámico del ciclo abierto de cada tarjeta (en paralelo).
    const openTotals = await Promise.all(
      cards.map(async (card) => {
        const open = card.cycles[0] ?? null;
        const total = open
          ? await this.cycles.calculateCycleTotal(open.id, card.id)
          : ZERO;
        return { card, open, total };
      }),
    );

    // Deuda del ciclo abierto (dinámica) menos adelantos ya pagados.
    let openDebt = ZERO;
    let totalCashback = ZERO;
    for (const { card, open, total } of openTotals) {
      if (open) openDebt = openDebt.plus(total.minus(open.totalPaid));
      totalCashback = totalCashback.plus(card.cashbackBalance);
    }

    // Deuda arrastrada de ciclos cerrados: Σ (total_charged − total_paid) > 0.
    const closedWithDebt = closedCycles.filter((c) =>
      c.totalCharged.minus(c.totalPaid).greaterThan(ZERO),
    );
    let closedDebt = ZERO;
    for (const c of closedWithDebt) {
      closedDebt = closedDebt.plus(c.totalCharged.minus(c.totalPaid));
    }

    // Deuda real total: ciclos cerrados con deuda + ciclo abierto en curso.
    const currentDebt = closedDebt.plus(openDebt);

    // Deuda por tarjeta con el criterio de computeCardBalances (Fix M3): solo
    // el ciclo cerrado MÁS RECIENTE con deuda (prevDebt) + ciclo abierto
    // (currentDebt). Difiere de `current_debt` de arriba, que suma TODOS los
    // ciclos cerrados con deuda; normalmente coinciden (la deuda se arrastra al
    // ciclo siguiente), pero si una tarjeta conservara deuda en más de un ciclo
    // cerrado, `current_debt` la contaría de más. `deuda_total_credito` es el
    // que cuadra con la vista por tarjeta (y elimina el ±$0.01 de M4).
    const perCardBalances = await Promise.all(
      cards.map((card) => this.cycles.computeCardBalances(card.id)),
    );
    // Fase 3b — calendario por tarjeta ("Próximos pagos"): próximo corte (fin del
    // ciclo abierto, con lo acumulado) y próxima fecha límite (ciclo cerrado más
    // reciente con deuda). Reutiliza computeCardBalances (sin fórmula nueva).
    const cardSchedule: CardScheduleItem[] = cards.map((card, i) => {
      const b = perCardBalances[i]!;
      return {
        card_id: card.id,
        card_name: card.name,
        cut_off: b.open ? { date: dateStr(b.open.endDate), amount: money(b.currentDebt) } : null,
        payment:
          b.prevWithDebt && b.prevDebt.greaterThan(ZERO)
            ? {
                date: dateStr(b.prevWithDebt.paymentDue),
                amount: money(b.prevDebt),
                days_until_due: diffInDays(b.prevWithDebt.paymentDue, today),
              }
            : null,
      };
    });

    let deudaAPagar = ZERO; // Σ deuda del ciclo anterior (lo que vence ahora)
    let deudaTotalCredito = ZERO; // Σ (anterior + actual)
    for (const b of perCardBalances) {
      deudaAPagar = deudaAPagar.plus(b.prevDebt);
      deudaTotalCredito = deudaTotalCredito.plus(b.totalDebt);
    }

    // upcoming_payments: el ciclo cerrado MÁS RECIENTE con deuda por tarjeta
    // (closedCycles viene ordenado closedAt desc → la 1ra ocurrencia gana).
    const seenCards = new Set<string>();
    const upcomingPayments = closedWithDebt
      .filter((c) => {
        if (seenCards.has(c.cardId)) return false;
        seenCards.add(c.cardId);
        return true;
      })
      .map((c) => ({
        card_id: c.cardId,
        card_name: c.card.name,
        payment_due: dateStr(c.paymentDue),
        estimated_amount: money(c.totalCharged.minus(c.totalPaid)),
        days_until_due: diffInDays(c.paymentDue, today),
      }))
      .sort((a, b) => a.days_until_due - b.days_until_due);

    let installmentsRemaining = ZERO;
    // Cuotas futuras de compras a meses que AÚN no están en ningún ciclo (Fix N1):
    // la cuota del mes en curso ya la cuenta calculateCycleTotal/deuda_ciclo_actual
    // (PARTE B suma 1 installmentAmount por plan activo), así que lo pendiente es
    // installmentAmount × (installments_remaining − 1).
    let futureInstallments = ZERO;
    for (const p of plans) {
      if (p.installmentAmount && p.installmentsRemaining) {
        installmentsRemaining = installmentsRemaining.plus(
          p.installmentAmount.mul(p.installmentsRemaining),
        );
        futureInstallments = futureInstallments.plus(
          p.installmentAmount.mul(p.installmentsRemaining - 1),
        );
      }
    }
    // deuda_total_credito = (anterior + actual por tarjeta) + cuotas futuras.
    deudaTotalCredito = deudaTotalCredito.plus(futureInstallments);

    // ── Débito ───────────────────────────────────────────────────
    const principals = accounts.filter((a) => !a.isSubAccount);
    let totalCash = ZERO;
    let totalInvestment = ZERO;
    for (const a of accounts) {
      if (a.type === AccountType.cash && !a.isSubAccount) {
        totalCash = totalCash.plus(a.currentBalance);
      }
      if (a.type === AccountType.investment) {
        totalInvestment = totalInvestment.plus(a.currentBalance);
      }
    }
    const totalDebit = totalCash.plus(totalInvestment);

    const accountsSummary = principals.map((p) => {
      // Fix H1: un sub-apartado vacío se conserva pero se oculta (null).
      const sub = accounts.find(
        (a) => a.isSubAccount && a.parentId === p.id && !a.currentBalance.isZero(),
      );
      const subBalance = sub ? sub.currentBalance : ZERO;
      return {
        id: p.id,
        name: p.name,
        type: p.type,
        balance: money(p.currentBalance),
        sub_account_balance: sub ? money(sub.currentBalance) : null,
        total: money(p.currentBalance.plus(subBalance)),
      };
    });

    // ── Alertas ──────────────────────────────────────────────────
    const pendingReconciliations = closedCycles.filter(
      (c) => !c.totalCharged.equals(c.totalPaid),
    ).length;

    // Fase 10b — LIQUIDEZ NETA (= net_position) = débito + ahorro con rendimiento − la
    // obligación TOTAL de crédito (con cuotas futuras, Fix N2). Lo invertido a plazo y en
    // bolsa ya no entra (v1.19.0–v1.20.0 sumaba el a plazo): va al patrimonio total.
    const term = await termPosition(this.prisma, userId, today);
    const netPosition = totalDebit.minus(deudaTotalCredito);

    // ── Crecimiento mensual de patrimonio (Fix P1) ───────────────
    // debit_total = Σ de TODAS las cuentas (principales + subs), distinto de
    // totalDebit de arriba (que excluye sub-cuentas cash). Los snapshots son la
    // foto del día 1 00:01. No afecta ningún otro campo.
    const monthlyGrowth = await this.buildMonthlyGrowth(userId, today, deudaTotalCredito);

    let totalAllAccounts = ZERO;
    for (const a of accounts) totalAllAccounts = totalAllAccounts.plus(a.currentBalance);
    // Fase 9-1/9-2/10a-2: préstamos e inmuebles (patrimonio total).
    const loansReceived = await loansOutstanding(this.prisma, userId);
    const receivable = await loansReceivable(this.prisma, userId);
    const props = await propertyPosition(this.prisma, userId);
    const brokers = await brokerPosition(this.prisma, userId); // Fase 10b
    const jobs = await jobsReceivable(this.prisma, userId); // Fase 11-1: aparte del de préstamos
    const netWorth = netWorthOf({ available: totalDebit, term: term.term, receivable, properties: props.value, loansReceived, cards: deudaTotalCredito, depositsHeld: props.depositsHeld, brokerCash: brokers.cash, stocks: brokers.stocks, jobsReceivable: jobs.receivable });

    return {
      snapshot_date: dateStr(today),
      month_start: monthStartSnap
        ? {
            month: `${monthStartSnap.month.getUTCFullYear()}-${String(monthStartSnap.month.getUTCMonth() + 1).padStart(2, '0')}`,
            debit_total: money(monthStartSnap.debitTotal),
            credit_debt_total: money(monthStartSnap.creditDebtTotal),
            net_position: money(monthStartSnap.netPosition),
            source: monthStartSnap.source,
          }
        : null,
      gastos_debito_mes_anterior: money(gastosMesAnteriorAgg._sum.amount ?? ZERO),
      credit: {
        card_schedule: cardSchedule,
        total_cards: cards.length,
        current_debt: money(currentDebt),
        deuda_a_pagar: money(deudaAPagar),
        deuda_total_credito: money(deudaTotalCredito),
        total_cashback: money(totalCashback),
        upcoming_payments: upcomingPayments,
        active_installment_plans: {
          count: plans.length,
          total_remaining: money(installmentsRemaining),
        },
      },
      debit: {
        total_all_accounts: money(totalAllAccounts),
        total_cash: money(totalCash),
        total_investment: money(totalInvestment),
        total_balance: money(totalDebit),
        accounts: accountsSummary,
        current_period: period
          ? {
              period_month: period.periodMonth,
              period_year: period.periodYear,
              start_date: dateStr(period.startDate),
              status: period.status,
            }
          : null,
      },
      net_position: money(netPosition),
      // Fase 10a-1: niveles (10a-2: no financiero = inmuebles; 10b: liquidez neta y bolsa).
      liquidity: {
        available: money(totalDebit),
        term: money(term.term),
        term_accrued_estimate: money(term.accruedNet),
        non_financial: money(props.value),
        net: money(netPosition),
        brokers: money(brokers.cash.plus(brokers.stocks)),
      },
      // Fase 9-1: la posición neta NO incluye préstamos; indicador aparte.
      loans: { received_outstanding: money(loansReceived), receivable: money(receivable) }, // Fase 9-2: por cobrar de los activos
      jobs: { receivable: money(jobs.receivable), open_count: jobs.openCount }, // Fase 11-1
      // Fase 10a-2: patrimonio total (aparte; la liquidez neta no cambia). 10b: + bolsa.
      net_worth: {
        total: money(netWorth),
        available: money(totalDebit),
        term: money(term.term),
        receivable: money(receivable),
        properties: money(props.value),
        loans_received: money(loansReceived),
        cards: money(deudaTotalCredito),
        deposits_held: money(props.depositsHeld),
        liquidity_net: money(netPosition),
        broker_cash: money(brokers.cash),
        stocks: money(brokers.stocks),
        stocks_price_date: dateStr(brokers.oldestPriceDate),
        stocks_unpriced: brokers.unpriced,
        jobs_receivable: money(jobs.receivable), // Fase 11-1
      },
      gastos_debito_mes: money(gastosDebitoMes),
      monthly_growth: monthlyGrowth,
      alerts: {
        unread_notifications: unreadCount,
        pending_credit_reconciliations: pendingReconciliations,
      },
    };
  }

  // ── Crecimiento mensual (Fix P1) ──────────────────────────────────
  // Compara la foto del día 1 (00:01) con el saldo en vivo. savings_ex_interest aísla
  // el ahorro real del rendimiento posteado.
  // Fase 10b: sobre la LIQUIDEZ NETA (todas las cuentas − tarjetas). Si una foto no guardó
  // tarjetas (reconstruida), ese mes va sin tarjetas en ambos extremos (cards_included =
  // false, estimado). "Movido a inversiones" = neto de traspasos a/desde a plazo y bolsa
  // (capital) del mes; ahorro = variación + movido − rendimientos. Las fotos no se recalculan.
  private async buildMonthlyGrowth(userId: string, today: Date, cardsLive: Prisma.Decimal) {
    const monthStartCur = dateOnly(today.getUTCFullYear(), today.getUTCMonth(), 1);
    const monthStartPrev = dateOnly(today.getUTCFullYear(), today.getUTCMonth() - 1, 1);

    const debitLiveAgg = await this.prisma.debitAccount.aggregate({
      where: { userId },
      _sum: { currentBalance: true },
    });
    const debitLive = debitLiveAgg._sum.currentBalance ?? ZERO;

    const [curSnap, prevSnap] = await Promise.all([
      this.prisma.monthlySnapshot.findUnique({ where: { userId_month: { userId, month: monthStartCur } } }),
      this.prisma.monthlySnapshot.findUnique({ where: { userId_month: { userId, month: monthStartPrev } } }),
    ]);

    const sumInRange = async (types: DebitTxType[], gte: Date, end: { lt: Date } | { lte: Date }, extra: Prisma.DebitTransactionWhereInput = {}): Promise<Prisma.Decimal> => {
      const agg = await this.prisma.debitTransaction.aggregate({
        where: { userId, type: { in: types }, transactionDate: { gte, ...end }, ...extra },
        _sum: { amount: true },
      });
      return agg._sum.amount ?? ZERO;
    };
    const interestInRange = (gte: Date, end: { lt: Date } | { lte: Date }) => sumInRange([DebitTxType.interest], gte, end);
    const movedInRange = async (gte: Date, end: { lt: Date } | { lte: Date }) =>
      (await sumInRange([DebitTxType.term_open, DebitTxType.broker_deposit], gte, end)).minus(await sumInRange([DebitTxType.term_close, DebitTxType.broker_withdrawal], gte, end));

    const ymLabel = (d: Date): string => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const statusOf = (variation: Prisma.Decimal, savings: Prisma.Decimal): 'real_growth' | 'interest_masked' | 'decline' => {
      if (savings.greaterThanOrEqualTo(ZERO)) return 'real_growth';
      if (variation.greaterThanOrEqualTo(ZERO)) return 'interest_masked';
      return 'decline';
    };
    const isEstimated = (s: SnapshotSource): boolean => s === SnapshotSource.reconstructed || s === SnapshotSource.late;
    const liquidityOf = (snap: { debitTotal: Prisma.Decimal; creditDebtTotal: Prisma.Decimal | null }, withCards: boolean) =>
      withCards ? snap.debitTotal.minus(snap.creditDebtTotal ?? ZERO) : snap.debitTotal;

    // Mes en curso: foto de inicio vs saldo en vivo (hasta hoy).
    let currentMonth = null;
    if (curSnap) {
      const cards = curSnap.creditDebtTotal !== null;
      const start = liquidityOf(curSnap, cards);
      const current = cards ? debitLive.minus(cardsLive) : debitLive;
      const variation = current.minus(start);
      const interest = await interestInRange(monthStartCur, { lte: today });
      const moved = await movedInRange(monthStartCur, { lte: today });
      const savings = variation.plus(moved).minus(interest);
      currentMonth = {
        month: ymLabel(monthStartCur),
        start_balance: money(start),
        current_balance: money(current),
        variation: money(variation),
        interest: money(interest),
        savings_ex_interest: money(savings),
        status: statusOf(variation.plus(moved), savings),
        source: curSnap.source,
        moved_to_investments: money(moved),
        cards_included: cards,
      };
    }

    // Mes anterior cerrado: foto de inicio (M-1) vs foto de fin (M).
    let previousMonth = null;
    if (prevSnap && curSnap) {
      const cards = prevSnap.creditDebtTotal !== null && curSnap.creditDebtTotal !== null;
      const start = liquidityOf(prevSnap, cards);
      const end = liquidityOf(curSnap, cards);
      const variation = end.minus(start);
      const interest = await interestInRange(monthStartPrev, { lt: monthStartCur });
      const moved = await movedInRange(monthStartPrev, { lt: monthStartCur });
      const savings = variation.plus(moved).minus(interest);
      previousMonth = {
        month: ymLabel(monthStartPrev),
        start_balance: money(start),
        end_balance: money(end),
        variation: money(variation),
        interest: money(interest),
        savings_ex_interest: money(savings),
        status: statusOf(variation.plus(moved), savings),
        estimated: isEstimated(prevSnap.source) || isEstimated(curSnap.source) || !cards,
        moved_to_investments: money(moved),
        cards_included: cards,
      };
    }

    return { current_month: currentMonth, previous_month: previousMonth };
  }
}
