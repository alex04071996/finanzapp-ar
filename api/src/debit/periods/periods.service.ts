import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MonthlyPeriod,
  MonthlyReconciliation,
  PeriodStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { civilToday, dateOnly } from '../../common/timezone';
import { dateStr, money } from '../debit.serializers';
import { isoStr } from '../../common/serialize';
import type {
  MonthlyPeriod as MonthlyPeriodDto,
  MonthlyReconciliation as MonthlyReconciliationDto,
  ClosePeriodResponse,
} from '@finanzapp/contracts';
import { ClosePeriodDto } from './dto/close-period.dto';
import { ClassifyReconciliationDto } from './dto/classify-reconciliation.dto';

function nextMonthYear(month: number, year: number): { month: number; year: number } {
  return month === 12 ? { month: 1, year: year + 1 } : { month: month + 1, year };
}

function serializePeriod(p: MonthlyPeriod): MonthlyPeriodDto {
  return {
    id: p.id,
    period_month: p.periodMonth,
    period_year: p.periodYear,
    start_date: dateStr(p.startDate),
    end_date: dateStr(p.endDate),
    status: p.status,
    closed_at: isoStr(p.closedAt),
  };
}

function serializeReconciliation(
  r: MonthlyReconciliation,
  accountName?: string,
): MonthlyReconciliationDto {
  return {
    id: r.id,
    period_id: r.periodId,
    account_id: r.accountId,
    ...(accountName !== undefined ? { account_name: accountName } : {}),
    calculated_balance: money(r.calculatedBalance),
    reported_balance: money(r.reportedBalance),
    difference: money(r.difference),
    difference_type: r.differenceType,
    notes: r.notes,
    created_at: isoStr(r.createdAt),
  };
}

@Injectable()
export class PeriodsService {
  constructor(private readonly prisma: PrismaService) {}

  // Idempotente: garantiza un periodo abierto para el usuario.
  async ensureOpenPeriodExists(userId: string): Promise<MonthlyPeriod> {
    const existing = await this.prisma.monthlyPeriod.findFirst({
      where: { userId, status: PeriodStatus.open },
    });
    if (existing) return existing;

    const today = civilToday(new Date());
    const year = today.getUTCFullYear();
    const month0 = today.getUTCMonth();
    try {
      return await this.prisma.monthlyPeriod.create({
        data: {
          userId,
          periodMonth: month0 + 1,
          periodYear: year,
          startDate: dateOnly(year, month0, 1),
          status: PeriodStatus.open,
        },
      });
    } catch (e) {
      // H-1 (segunda barrera, monthly_periods_one_open_per_user): esta
      // llamada no toma candado — si otra ya insertó el abierto mientras
      // tanto (p. ej. un close() en curso), el índice único parcial lo
      // rechaza aquí. Ya existe uno: se devuelve ese en vez de 500.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.monthlyPeriod.findFirstOrThrow({ where: { userId, status: PeriodStatus.open } });
      }
      throw e;
    }
  }

  async getCurrent(userId: string) {
    const period = await this.prisma.monthlyPeriod.findFirst({
      where: { userId, status: PeriodStatus.open },
    });
    if (!period) {
      throw new NotFoundException('No hay periodo abierto');
    }

    const accounts = await this.prisma.debitAccount.findMany({
      where: { userId, isSubAccount: false, archivedAt: null }, // Fix H1
      orderBy: { createdAt: 'asc' },
      include: { children: { where: { isSubAccount: true } } },
    });

    return {
      ...serializePeriod(period),
      accounts_summary: accounts.map((a) => {
        // Fix H1: sub-apartado vacío oculto.
        const sub = a.children.find((c) => c.isSubAccount && !c.currentBalance.isZero());
        return {
          account_id: a.id,
          account_name: a.name,
          type: a.type,
          calculated_balance: money(a.currentBalance),
          sub_account_balance: sub ? money(sub.currentBalance) : null,
        };
      }),
    };
  }

  async list(userId: string, limit: number, offset: number) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.monthlyPeriod.findMany({
        where: { userId },
        orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
        take: limit,
        skip: offset,
      }),
      this.prisma.monthlyPeriod.count({ where: { userId } }),
    ]);
    // Fase 3c-4: resumen de la conciliación de cada periodo (una sola consulta).
    const recs = items.length
      ? await this.prisma.monthlyReconciliation.findMany({
          where: { periodId: { in: items.map((p) => p.id) } },
          select: { periodId: true, difference: true, differenceType: true },
        })
      : [];
    return {
      total,
      limit,
      offset,
      items: items.map((p) => {
        const own = recs.filter((r) => r.periodId === p.id);
        const withDiff = own.filter((r) => !r.difference.isZero());
        return {
          ...serializePeriod(p),
          summary: {
            accounts: own.length,
            with_difference: withDiff.length,
            unclassified: withDiff.filter((r) => r.differenceType === null).length,
            total_difference: money(own.reduce((a, r) => a.plus(r.difference), new Prisma.Decimal(0))),
          },
        };
      }),
    };
  }

  // Corte mensual.
  async close(userId: string, dto: ClosePeriodDto): Promise<ClosePeriodResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.monthlyPeriod.findFirst({
        where: { userId, status: PeriodStatus.open },
        select: { id: true },
      });
      if (!existing) {
        throw new ConflictException('No hay periodo abierto para cerrar');
      }
      // H-1: bloquea el periodo y relee su estado DESPUÉS del candado — dos
      // cierres en paralelo ya no pueden crear dos periodos "siguientes" a la
      // vez (el segundo, tras el candado, ve que ya se cerró y se rechaza).
      await tx.$queryRaw`SELECT id FROM monthly_periods WHERE id = ${existing.id} FOR UPDATE`;
      const period = await tx.monthlyPeriod.findUnique({ where: { id: existing.id } });
      if (!period || period.status !== PeriodStatus.open) {
        throw new ConflictException('No hay periodo abierto para cerrar');
      }

      // Balances siempre presentes aquí (calculated/reported/difference son Decimal
      // no-null); el tipo local ahora lo refleja y cuadra con ClosePeriodResponse.
      const summary: Array<{
        account_id: string;
        account_name: string;
        calculated_balance: string;
        reported_balance: string;
        difference: string;
        has_difference: boolean;
      }> = [];

      for (const entry of dto.account_balances) {
        const account = await tx.debitAccount.findFirst({
          where: { id: entry.account_id, userId, isSubAccount: false, archivedAt: null },
        });
        if (!account) {
          throw new NotFoundException(
            `Cuenta ${entry.account_id} no encontrada`,
          );
        }

        const calculated = account.currentBalance;
        const reported = new Prisma.Decimal(entry.reported_balance);
        const difference = reported.minus(calculated);

        await tx.monthlyReconciliation.create({
          data: {
            userId, // Fase 12-1: cascada directa desde users
            periodId: period.id,
            accountId: account.id,
            calculatedBalance: calculated,
            reportedBalance: reported,
            difference,
            differenceType: null,
          },
        });

        // El saldo reportado es el nuevo punto de partida.
        await tx.debitAccount.update({
          where: { id: account.id },
          data: { currentBalance: reported },
        });

        summary.push({
          account_id: account.id,
          account_name: account.name,
          calculated_balance: money(calculated),
          reported_balance: money(reported),
          difference: money(difference),
          has_difference: !difference.isZero(),
        });
      }

      const today = civilToday(new Date());
      const closed = await tx.monthlyPeriod.update({
        where: { id: period.id },
        data: {
          status: PeriodStatus.closed,
          closedAt: new Date(),
          endDate: today,
        },
      });

      const nm = nextMonthYear(period.periodMonth, period.periodYear);
      let next: MonthlyPeriod;
      try {
        next = await tx.monthlyPeriod.create({
          data: {
            userId,
            periodMonth: nm.month,
            periodYear: nm.year,
            startDate: dateOnly(nm.year, nm.month - 1, 1),
            status: PeriodStatus.open,
          },
        });
      } catch (e) {
        // H-1 (segunda barrera, monthly_periods_one_open_per_user): el
        // candado de arriba protege contra dos close() a la vez, pero no
        // contra ensureOpenPeriodExists() (sin candado) insertando un
        // abierto en esta misma ventana. El índice único parcial lo
        // atrapa; se rechaza con 409 en vez de los dos periodos abiertos.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new ConflictException('Ya existe un periodo abierto para este usuario');
        }
        throw e;
      }

      return { closed, next, summary };
    });

    return {
      period_closed: {
        id: result.closed.id,
        period_month: result.closed.periodMonth,
        period_year: result.closed.periodYear,
      },
      next_period: {
        id: result.next.id,
        period_month: result.next.periodMonth,
        period_year: result.next.periodYear,
      },
      reconciliation_summary: result.summary,
    };
  }

  async classify(
    userId: string,
    periodId: string,
    accountId: string,
    dto: ClassifyReconciliationDto,
  ) {
    const period = await this.prisma.monthlyPeriod.findFirst({
      where: { id: periodId, userId },
    });
    if (!period) {
      throw new NotFoundException('Periodo no encontrado');
    }
    if (period.status !== PeriodStatus.closed) {
      throw new ConflictException(
        'Solo se puede clasificar en un periodo cerrado',
      );
    }

    const rec = await this.prisma.monthlyReconciliation.findFirst({
      where: { periodId, accountId },
    });
    if (!rec) {
      throw new NotFoundException('Reconciliación no encontrada');
    }

    const updated = await this.prisma.monthlyReconciliation.update({
      where: { id: rec.id },
      data: { differenceType: dto.difference_type, notes: dto.notes ?? null },
    });
    return serializeReconciliation(updated);
  }

  async getReconciliation(userId: string, periodId: string) {
    const period = await this.prisma.monthlyPeriod.findFirst({
      where: { id: periodId, userId },
    });
    if (!period) {
      throw new NotFoundException('Periodo no encontrado');
    }

    const recs = await this.prisma.monthlyReconciliation.findMany({
      where: { periodId },
      include: { account: true },
      orderBy: { createdAt: 'asc' },
    });
    return recs.map((r) => serializeReconciliation(r, r.account.name));
  }
}
