import { Injectable } from '@nestjs/common';
import { DebitTxType, Prisma } from '@prisma/client';
import type { DebitAccountOverview, DebitOverviewResponse } from '@finanzapp/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, civilToday, dateOnly } from '../../common/timezone';
import { dateStr, isoStr, money } from '../../common/serialize';
import { serializeInvestmentConfig } from '../debit.serializers';

const ZERO = new Prisma.Decimal(0);

// Mes en curso [día 1, hoy] y mes anterior completo, en fechas civiles.
export function monthWindows(today: Date): { cur: { from: Date; to: Date }; prev: { from: Date; to: Date } } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const curFrom = dateOnly(y, m, 1);
  return {
    cur: { from: curFrom, to: today },
    prev: { from: m === 0 ? dateOnly(y - 1, 11, 1) : dateOnly(y, m - 1, 1), to: addDays(curFrom, -1) },
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Lista de cuentas de débito con su resumen (Fase 3c-3). Fuente ÚNICA de la
// pantalla /debit de la web y del Excel "Cuentas". Mismas reglas que
// serializeAccount (excedente oculto si está en 0, Fix H1) y que remove()
// (can_archive: principal y excedente en 0).
// ─────────────────────────────────────────────────────────────────────────
@Injectable()
export class DebitOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(userId: string, includeArchived: boolean): Promise<DebitOverviewResponse> {
    const today = civilToday(new Date());
    const { cur, prev } = monthWindows(today);
    const accounts = await this.prisma.debitAccount.findMany({
      where: { userId, isSubAccount: false, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'asc' },
      include: { investmentConfig: true, children: { include: { investmentConfig: true }, orderBy: { createdAt: 'asc' } } },
    });

    // Rendimientos por cuenta (principal y sub-apartados) en ambos meses: una consulta.
    const ids = accounts.flatMap((a) => [a.id, ...a.children.map((c) => c.id)]);
    const interestRows = ids.length
      ? await this.prisma.debitTransaction.findMany({
          where: { userId, accountId: { in: ids }, type: DebitTxType.interest, transactionDate: { gte: prev.from, lte: cur.to } },
          select: { accountId: true, amount: true, transactionDate: true },
        })
      : [];
    const interest = new Map<string, { cur: Prisma.Decimal; prev: Prisma.Decimal }>();
    for (const r of interestRows) {
      const e = interest.get(r.accountId) ?? { cur: ZERO, prev: ZERO };
      if (r.transactionDate.getTime() >= cur.from.getTime()) e.cur = e.cur.plus(r.amount);
      else e.prev = e.prev.plus(r.amount);
      interest.set(r.accountId, e);
    }

    const items: DebitAccountOverview[] = accounts.map((a) => {
      const subs = a.children.filter((c) => c.isSubAccount);
      // Mismo criterio que serializeAccount: el excedente visible es el primero con saldo.
      const sub = subs.find((c) => !c.currentBalance.isZero()) ?? null;
      const group = [a.id, ...subs.map((s) => s.id)];
      const sum = (k: 'cur' | 'prev') => group.reduce((acc, id) => acc.plus(interest.get(id)?.[k] ?? ZERO), ZERO);
      const total = a.currentBalance.plus(sub ? sub.currentBalance : ZERO);
      const allZero = a.currentBalance.isZero() && subs.every((s) => s.currentBalance.isZero());
      return {
        id: a.id,
        name: a.name,
        type: a.type,
        archived_at: isoStr(a.archivedAt),
        created_at: isoStr(a.createdAt),
        principal_balance: money(a.currentBalance),
        excedente: sub
          ? {
              id: sub.id,
              balance: money(sub.currentBalance),
              investment_config: sub.investmentConfig ? serializeInvestmentConfig(sub.investmentConfig) : null,
            }
          : null,
        total_balance: money(total),
        investment_config: a.investmentConfig ? serializeInvestmentConfig(a.investmentConfig) : null,
        interest_month: money(sum('cur')),
        interest_prev_month: money(sum('prev')),
        can_archive: !a.archivedAt && allZero,
      };
    });

    const active = items.filter((i) => !i.archived_at);
    const tot = (f: (i: DebitAccountOverview) => string | null | undefined) =>
      money(active.reduce((acc, i) => acc.plus(f(i) ?? '0'), ZERO));
    return {
      items,
      totals: {
        total_balance: tot((i) => i.total_balance),
        excedentes: tot((i) => i.excedente?.balance),
        interest_month: tot((i) => i.interest_month),
        interest_prev_month: tot((i) => i.interest_prev_month),
      },
      month: { from: dateStr(cur.from), to: dateStr(cur.to) },
    };
  }
}
